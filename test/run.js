// Tests the module against the simulated receiver. Run: node --import ./test/register.js test/run.js
import assert from 'node:assert/strict'
import http from 'node:http'
import dgram from 'node:dgram'
import { createFakeReceiver } from './fake-receiver.js'
import Module, { UpgradeScripts } from '../src/main.js'
import {
	clampToRange,
	isDefaultZoneName,
	parseFrequency,
	parseLegacyInputNames,
	parseLegacyZoneName,
	prettyId,
	tunerFrequency,
	volumeInfo,
} from '../src/model.js'
import { normaliseHost } from '../src/yxc.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let passed = 0
let failed = 0
async function step(name, fn) {
	try {
		await fn()
		passed++
		console.log(`✔ ${name}`)
	} catch (err) {
		failed++
		console.log(`✘ ${name}\n   ${err.stack}`)
	}
}
async function waitFor(fn, ms = 3000, label = 'condition') {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (fn()) return
		await sleep(20)
	}
	throw new Error(`timeout waiting for ${label}`)
}

// ---- definition validation, following the field schemas in companion-module-base host/src/schema/options.ts
function validateFields(where, fields) {
	const ids = new Set()
	for (const f of fields) {
		assert.ok(f.id && typeof f.id === 'string', `${where}: field without id`)
		assert.ok(!ids.has(f.id), `${where}: duplicate id ${f.id}`)
		ids.add(f.id)
		assert.ok(typeof f.label === 'string', `${where}.${f.id}: label`)
		switch (f.type) {
			case 'number':
				for (const k of ['default', 'min', 'max'])
					assert.equal(typeof f[k], 'number', `${where}.${f.id}: number needs ${k}`)
				assert.ok(f.default >= f.min && f.default <= f.max, `${where}.${f.id}: default out of range`)
				break
			case 'dropdown':
				assert.ok(Array.isArray(f.choices) && f.choices.length, `${where}.${f.id}: choices`)
				for (const c of f.choices)
					assert.ok(c.id !== undefined && typeof c.label === 'string', `${where}.${f.id}: choice shape`)
				if (!f.allowCustom)
					assert.ok(
						f.choices.some((c) => c.id === f.default),
						`${where}.${f.id}: default ${f.default} not in choices`,
					)
				break
			case 'checkbox':
				assert.equal(typeof f.default, 'boolean', `${where}.${f.id}: checkbox default`)
				break
			case 'static-text':
				assert.equal(typeof f.value, 'string', `${where}.${f.id}: static-text value`)
				break
			case 'textinput':
				if (f.default !== undefined) assert.equal(typeof f.default, 'string')
				break
			default:
				throw new Error(`${where}.${f.id}: unexpected type ${f.type}`)
		}
		assert.equal(typeof f.isVisible, 'undefined', `${where}.${f.id}: isVisible functions are ignored in API 2`)
		if (f.isVisibleExpression !== undefined) assert.equal(typeof f.isVisibleExpression, 'string')
	}
	return ids
}

function validateDefinitions(m) {
	validateFields('config', m.getConfigFields())
	const actionOpts = {}
	for (const [id, a] of Object.entries(m.actionDefs)) {
		assert.ok(a.name, `action ${id} name`)
		assert.equal(typeof a.callback, 'function', `action ${id} callback`)
		actionOpts[id] = validateFields(`action ${id}`, a.options)
	}
	const fbOpts = {}
	for (const [id, f] of Object.entries(m.feedbackDefs)) {
		assert.ok(['boolean', 'advanced'].includes(f.type), `feedback ${id} type`)
		if (f.type === 'boolean') assert.ok(f.defaultStyle, `feedback ${id} defaultStyle`)
		assert.equal(typeof f.subscribe, 'undefined', `feedback ${id}: subscribe removed in API 2`)
		fbOpts[id] = validateFields(`feedback ${id}`, f.options)
	}
	const varIds = new Set(Object.keys(m.varDefs))
	for (const [id, d] of Object.entries(m.varDefs)) {
		assert.match(id, /^[a-z0-9_]+$/, `variable id ${id}`)
		assert.ok(d.name, `variable ${id} name`)
	}
	const referenced = new Set()
	for (const section of m.presetStructure) {
		assert.ok(section.id && section.name, 'preset section id/name')
		assert.ok(section.definitions.length, `section ${section.id} is empty`)
		for (const def of section.definitions) {
			const keys = typeof def === 'string' ? [def] : def.presets
			if (typeof def !== 'string') {
				assert.ok(def.id && def.name && def.type === 'simple', `group in ${section.id} needs id, name, type`)
				assert.ok(Array.isArray(def.presets) && def.presets.length, `group ${def.id} presets`)
			}
			for (const key of keys) {
				assert.ok(!referenced.has(key), `preset ${key} placed twice`)
				referenced.add(key)
				assert.ok(m.presets[key], `structure references missing preset ${key}`)
			}
		}
	}
	const label = m.label
	for (const [key, p] of Object.entries(m.presets)) {
		assert.ok(referenced.has(key), `preset ${key} not placed in structure`)
		assert.equal(p.type, 'simple', `preset ${key} type`)
		assert.equal(p.category, undefined, `preset ${key}: category removed in API 2`)
		assert.ok(p.name && typeof p.style.text === 'string', `preset ${key} name/text`)
		for (const s of p.steps) {
			for (const a of [...s.down, ...s.up]) {
				assert.ok(actionOpts[a.actionId], `preset ${key}: unknown action ${a.actionId}`)
				for (const k of Object.keys(a.options))
					assert.ok(actionOpts[a.actionId].has(k), `preset ${key}: action ${a.actionId} has no option ${k}`)
				for (const k of actionOpts[a.actionId])
					assert.ok(k in a.options, `preset ${key}: action ${a.actionId} misses option ${k}`)
			}
		}
		for (const f of p.feedbacks) {
			assert.ok(fbOpts[f.feedbackId], `preset ${key}: unknown feedback ${f.feedbackId}`)
			for (const k of Object.keys(f.options))
				assert.ok(fbOpts[f.feedbackId].has(k), `preset ${key}: feedback ${f.feedbackId} has no option ${k}`)
		}
		for (const [, v] of String(p.style.text).matchAll(new RegExp(`\\$\\(${label}:([^)]+)\\)`, 'g')))
			assert.ok(varIds.has(v), `preset ${key} uses unknown variable ${v}`)
	}
	assert.deepEqual([...m.undefinedVariableWrites], [], 'variables written without definition')
}

const run = (m, id, options = {}) => {
	const def = m.actionDefs[id]
	assert.ok(def, `no action ${id}`)
	const full = {}
	for (const f of def.options) full[f.id] = f.default
	return def.callback({ options: { ...full, ...options } })
}
const feedback = (m, id, options = {}) => {
	const def = m.feedbackDefs[id]
	const full = {}
	for (const f of def.options) full[f.id] = f.default
	return def.callback({ options: { ...full, ...options } })
}
const baseConfig = (port, extra = {}) => ({
	host: '127.0.0.1',
	port,
	pollInterval: 300,
	timeout: 1500,
	events: true,
	eventPort: 0,
	...extra,
})

async function makeInstance(config) {
	const m = new Module({ label: 'yxc' })
	await m.init(config, true, {})
	return m
}

// ------------------------------------------------------------------- unit tests

await step('helpers: prettyId, ranges, frequencies, host parsing', () => {
	assert.equal(prettyId('hdmi1'), 'HDMI 1')
	assert.equal(prettyId('net_radio'), 'Net Radio')
	assert.equal(prettyId('2ch_stereo'), '2ch Stereo')
	assert.equal(prettyId('sci-fi'), 'Sci-Fi')
	assert.equal(prettyId('bd_dvd'), 'BD DVD')
	assert.equal(clampToRange(80.5, { min: 0, max: 161, step: 1 }), 81)
	assert.equal(clampToRange(-23.3, { min: -80.5, max: 16.5, step: 0.5 }), -23.5)
	assert.equal(clampToRange(500, { min: 0, max: 161, step: 1 }), 161)
	assert.equal(parseFrequency('101.5', 'fm'), 101500)
	assert.equal(parseFrequency('101,5 MHz', 'fm'), 101500)
	assert.equal(parseFrequency('1395', 'am'), 1395)
	assert.equal(parseFrequency('abc', 'fm'), null)
	assert.equal(tunerFrequency({ band: 'fm', fm: { freq: 98100 } }), '98.10 MHz')
	assert.equal(tunerFrequency({ band: 'dab', dab: { freq: 225648, ch_label: '12B' } }), '12B 225.648 MHz')
	assert.deepEqual(normaliseHost('http://192.168.1.20:8080/YamahaExtendedControl/v1'), {
		host: '192.168.1.20',
		port: 8080,
	})
	assert.deepEqual(normaliseHost(' 10.0.0.5 '), { host: '10.0.0.5', port: undefined })
	const vi = volumeInfo(
		{ volume: 81, actual_volume: { mode: 'db', value: -40, unit: 'dB' } },
		{ min: 0, max: 161, step: 1 },
	)
	assert.deepEqual(vi, { raw: 81, percent: 50, db: -40, display: '-40.0 dB' })
	const vn = volumeInfo({ volume: 30 }, { min: 0, max: 60, step: 1 })
	assert.deepEqual(vn, { raw: 30, percent: 50, db: null, display: '30' })
	assert.deepEqual(UpgradeScripts, [])
	assert.equal(
		parseLegacyZoneName(
			'<YAMAHA_AV rsp="GET" RC="0"><Main_Zone><Config><Name><Zone>Stue &amp; kj&#248;kken</Zone></Name></Config></Main_Zone></YAMAHA_AV>',
		),
		'Stue & kjøkken',
	)
	assert.ok(
		isDefaultZoneName('Main_Zone') && isDefaultZoneName('Zone2') && isDefaultZoneName('') && !isDefaultZoneName('Sove'),
	)
	const names = parseLegacyInputNames(
		'<Config><Name><Input><HDMI_1>CD:2</HDMI_1><HDMI_5>HDMI5</HDMI_5><V_AUX>V-AUX</V_AUX><AV_2>Platespiller</AV_2></Input></Name></Config>',
	)
	assert.deepEqual(
		[...names],
		[
			['hdmi1', 'CD:2'],
			['av2', 'Platespiller'],
		],
	)
})

await step('no host: BadConfig and valid default definitions', async () => {
	const m = await makeInstance({ host: '' })
	assert.equal(m.status, 'bad_config')
	validateDefinitions(m)
	assert.ok(m.presets.main_power && m.presets.main_vol_up)
	await assert.rejects(run(m, 'power', { zone: 'main' }), /Enter the IP address/)
	await m.destroy()
})

// ------------------------------------------------------------------- against the fake receiver

const fake = createFakeReceiver()
const port = await fake.listen()
const m = await makeInstance(baseConfig(port))

await step('discovery: status OK, device info, zones, names', async () => {
	await waitFor(() => m.status === 'ok', 3000, 'status ok')
	assert.equal(m.variables.model, 'RX-A2A')
	assert.equal(m.variables.firmware, '1.71')
	assert.equal(m.variables.main_name, 'Living Room')
	assert.equal(m.variables.zone2_name, 'Kitchen')
	assert.equal(m.variables.main_power, 'standby')
	assert.equal(m.variables.main_input_name, 'Apple TV')
	assert.equal(m.variables.main_volume, 60)
	assert.equal(m.variables.main_volume_db, -50.5)
	assert.equal(m.variables.main_volume_display, '-50.5 dB')
	assert.equal(m.variables.speaker_a, true)
	assert.equal(m.variables.tuner_frequency, '98.10 MHz')
	assert.equal(m.variables.tuner_station, 'NRK P1')
	assert.deepEqual(
		m.zoneChoices().map((c) => c.label),
		['Living Room', 'Kitchen'],
	)
	assert.ok(m.logs.some(([l, t]) => l === 'info' && /Connected to Yamaha RX-A2A/.test(t)))
})

await step('definitions after discovery are valid and use the receiver data', () => {
	validateDefinitions(m)
	const inputs = m.actionDefs.input.options.find((o) => o.id === 'input').choices
	assert.ok(inputs.some((c) => c.id === 'hdmi1' && c.label === 'Apple TV'))
	assert.ok(inputs.some((c) => c.id === 'net_radio' && c.label === 'Net Radio'))
	assert.equal(m.presets['main_input_hdmi2'].style.text, 'PlayStation')
	assert.ok(m.presets['main_program_sci_fi'], 'sound program preset with sanitized key')
	assert.ok(!m.presets['zone2_input_hdmi1'], 'zone2 has no HDMI inputs')
	assert.ok(m.presets.main_switch_pure_direct && m.presets.main_scene_4 && !m.presets.main_scene_5)
	assert.ok(m.presets.tuner_band_dab && m.presets.netusb_play_pause && m.presets.system_speaker_b)
	assert.ok(m.presets.menu_cursor_up && m.presets.menu_key_option)
	assert.ok(!m.varDefs.zone2_pure_direct && m.varDefs.main_pure_direct)
	const sections = m.presetStructure.map((s) => s.id)
	assert.deepEqual(sections, [
		'power',
		'volume',
		'inputs',
		'programs',
		'sound',
		'scenes',
		'netusb',
		'netusb_presets',
		'tuner',
		'tuner_presets',
		'system',
		'menu',
	])
})

await step('requests carry X-AppName and X-AppPort for events', () => {
	const last = fake.log.filter((e) => e.path).at(-1)
	assert.equal(last.appName, 'MusicCast/1.0(Companion)')
	assert.equal(Number(last.appPort), m.listener.port)
	assert.match(m.variables.events, /^listening on UDP \d+ \(\d+ received\)$/)
})

await step('power: toggle, on, standby, with feedback', async () => {
	await run(m, 'power', { zone: 'main', state: 'toggle' })
	assert.equal(fake.state.main.power, 'on')
	assert.equal(feedback(m, 'power_on', { zone: 'main' }), true)
	assert.equal(m.variables.main_power, 'on')
	await run(m, 'power', { zone: 'zone2', state: 'on' })
	assert.equal(fake.state.zone2.power, 'on')
	await run(m, 'power', { zone: 'zone2', state: 'standby' })
	assert.equal(fake.state.zone2.power, 'standby')
	assert.equal(feedback(m, 'power_on', { zone: 'zone2' }), false)
})

await step('volume: percent, steps, dB, up/down', async () => {
	await run(m, 'volume_set', { zone: 'main', unit: 'percent', value: 50 })
	assert.equal(fake.state.main.volume, 81)
	await run(m, 'volume_set', { zone: 'main', unit: 'steps', value: 100 })
	assert.equal(fake.state.main.volume, 100)
	await run(m, 'volume_set', { zone: 'main', unit: 'db', value: -20 })
	assert.equal(fake.state.main.volume, 121)
	await waitFor(() => m.variables.main_volume_display === '-20.0 dB', 2000, 'dB display after refresh')
	await run(m, 'volume_step', { zone: 'main', direction: 'up', steps: 2 })
	assert.equal(fake.state.main.volume, 123)
	assert.equal(m.variables.main_volume, 123, 'optimistic update')
	await run(m, 'volume_step', { zone: 'main', direction: 'down', steps: 4 })
	assert.equal(fake.state.main.volume, 119)
	const upReq = fake.log.filter((e) => e.path?.includes('setVolume?volume=up')).at(-1)
	assert.match(upReq.path, /step=2/)
	await assert.rejects(run(m, 'volume_set', { zone: 'zone2', unit: 'db', value: -20 }), /does not take volume in dB/)
	await run(m, 'volume_set', { zone: 'main', unit: 'percent', value: 500 })
	assert.equal(fake.state.main.volume, 161, 'clamped to the range')
	assert.equal(feedback(m, 'volume_compare', { zone: 'main', unit: 'percent', op: 'gte', value: 99 }), true)
	await run(m, 'volume_set', { zone: 'main', unit: 'percent', value: 25 })
})

await step('mute with feedback', async () => {
	await run(m, 'mute', { zone: 'main', state: 'toggle' })
	assert.equal(fake.state.main.mute, true)
	assert.equal(feedback(m, 'muted', { zone: 'main' }), true)
	await run(m, 'mute', { zone: 'main', state: 'off' })
	assert.equal(fake.state.main.mute, false)
	assert.equal(m.variables.main_mute, false)
})

await step('input: powers the zone on first, autoplay option, feedback', async () => {
	await run(m, 'input', { zone: 'zone2', input: 'spotify', power_on: true, no_autoplay: true })
	assert.equal(fake.state.zone2.power, 'on')
	assert.equal(fake.state.zone2.input, 'spotify')
	assert.equal(fake.log.filter((e) => 'inputMode' in e).at(-1).inputMode, 'autoplay_disabled')
	assert.equal(feedback(m, 'input_active', { zone: 'zone2', input: 'spotify', when_on: true }), true)
	await run(m, 'input', { zone: 'main', input: 'hdmi2' })
	assert.equal(m.variables.main_input_name, 'PlayStation')
	await run(m, 'power', { zone: 'zone2', state: 'standby' })
	assert.equal(feedback(m, 'input_active', { zone: 'zone2', input: 'spotify', when_on: true }), false)
	assert.equal(feedback(m, 'input_active', { zone: 'zone2', input: 'spotify', when_on: false }), true)
	await assert.rejects(run(m, 'input', { zone: 'zone2', input: 'spotify', power_on: false }), /guarded/)
})

await step('sound program, Pure Direct and other switches', async () => {
	await run(m, 'sound_program', { zone: 'main', program: 'sci-fi' })
	assert.equal(fake.state.main.sound_program, 'sci-fi')
	assert.equal(feedback(m, 'sound_program_active', { zone: 'main', program: 'sci-fi' }), true)
	assert.equal(m.variables.main_sound_program_name, 'Sci-Fi')
	await assert.rejects(run(m, 'sound_program', { zone: 'main', program: 'disco' }), /invalid parameter/)
	await run(m, 'zone_switch', { zone: 'main', feature: 'pure_direct', state: 'toggle' })
	assert.equal(fake.state.main.pure_direct, true)
	assert.equal(feedback(m, 'zone_switch_on', { zone: 'main', feature: 'pure_direct' }), true)
	await run(m, 'zone_switch', { zone: 'main', feature: 'surround_3d', state: 'on' })
	assert.equal(fake.state.main.surround_3d, true)
	await run(m, 'zone_switch', { zone: 'main', feature: 'pure_direct', state: 'toggle' })
	assert.equal(fake.state.main.pure_direct, false)
})

await step('levels: subwoofer, dialogue, bass/treble with range clamping', async () => {
	await run(m, 'level', { zone: 'main', parameter: 'subwoofer_volume', operation: 'increase', value: 1 })
	assert.equal(fake.state.main.subwoofer_volume, 1)
	await run(m, 'level', { zone: 'main', parameter: 'subwoofer_volume', operation: 'set', value: 40 })
	assert.equal(fake.state.main.subwoofer_volume, 12)
	await run(m, 'level', { zone: 'main', parameter: 'bass', operation: 'set', value: 3 })
	assert.deepEqual(fake.state.main.tone_control, { mode: 'manual', bass: 3, treble: 0 })
	await run(m, 'level', { zone: 'main', parameter: 'treble', operation: 'decrease', value: 2 })
	assert.deepEqual(fake.state.main.tone_control, { mode: 'manual', bass: 3, treble: -2 })
	await run(m, 'level', { zone: 'main', parameter: 'dialogue_level', operation: 'increase', value: 5 })
	assert.equal(fake.state.main.dialogue_level, 3)
	assert.equal(m.variables.main_bass, 3)
	assert.equal(m.variables.main_dialogue_level, 3)
})

await step('sleep cycle, scenes, cursor, menu', async () => {
	await run(m, 'sleep', { zone: 'main', sleep: 'cycle' })
	assert.equal(fake.state.main.sleep, 30)
	await run(m, 'sleep', { zone: 'main', sleep: 'cycle' })
	assert.equal(fake.state.main.sleep, 60)
	assert.equal(feedback(m, 'sleep_active', { zone: 'main' }), true)
	await run(m, 'sleep', { zone: 'main', sleep: '0' })
	assert.equal(fake.state.main.sleep, 0)
	await run(m, 'scene', { zone: 'main', num: 2 })
	await assert.rejects(run(m, 'scene', { zone: 'main', num: 7 }), /has 4 scenes/)
	await run(m, 'cursor', { zone: 'main', cursor: 'up' })
	await run(m, 'menu', { zone: 'main', menu: 'option' })
	assert.ok(fake.log.some((e) => e.path === '/YamahaExtendedControl/v1/main/controlMenu?menu=option'))
	fake.opts.menuTypo = true
	await run(m, 'menu', { zone: 'main', menu: 'home' })
	assert.ok(
		fake.log.some((e) => e.path === '/YamahaExtendedControl/v1/main/controlMemu?menu=home'),
		'fallback spelling',
	)
	fake.opts.menuTypo = false
})

await step('system: speakers, HDMI out, dimmer', async () => {
	await run(m, 'system_switch', { feature: 'speaker_b', state: 'toggle' })
	assert.equal(fake.state.func.speaker_b, true)
	assert.equal(feedback(m, 'system_switch_on', { feature: 'speaker_b' }), true)
	await run(m, 'system_switch', { feature: 'hdmi_out_2', state: 'on' })
	assert.equal(fake.state.func.hdmi_out_2, true)
	await run(m, 'dimmer', { mode: 'next' })
	assert.equal(fake.state.func.dimmer, 0)
	await run(m, 'dimmer', { mode: 'next' })
	await run(m, 'dimmer', { mode: 'next' })
	assert.equal(fake.state.func.dimmer, 2)
	await run(m, 'dimmer', { mode: 'next' })
	assert.equal(fake.state.func.dimmer, -1, 'wraps to auto')
	await run(m, 'dimmer', { mode: 'set', value: 9 })
	assert.equal(fake.state.func.dimmer, 2, 'clamped to the range')
	assert.equal(m.variables.dimmer, 2)
})

await step('network playback: play/pause, repeat, shuffle, favourites, variables', async () => {
	await run(m, 'netusb_preset', { zone: 'main', num: 3 })
	await waitFor(() => m.variables.main_input === 'net_radio', 2000, 'zone refresh after preset')
	await run(m, 'netusb_playback', { playback: 'play_pause' })
	assert.equal(fake.state.netusb.playback, 'play')
	await waitFor(() => m.variables.netusb_track === 'Take On Me', 2000, 'netusb refresh')
	assert.equal(m.variables.netusb_time, '0:00 / 3:45')
	assert.equal(
		m.variables.netusb_albumart_url,
		`http://127.0.0.1:${port}/YamahaRemoteControl/AlbumART/AlbumART3929.jpg`,
	)
	assert.equal(feedback(m, 'playback_state', { source: 'netusb', state: 'play' }), true)
	await run(m, 'netusb_toggle', { what: 'repeat' })
	await run(m, 'netusb_toggle', { what: 'shuffle' })
	await waitFor(
		() => m.variables.netusb_repeat === 'one' && m.variables.netusb_shuffle === 'on',
		2000,
		'repeat/shuffle',
	)
})

await step('tuner: band, direct frequency, presets, feedback', async () => {
	await run(m, 'input', { zone: 'main', input: 'tuner' })
	await run(m, 'tuner_tune', { tuning: 'direct', frequency: '101.5' })
	assert.equal(fake.state.tuner.fm.freq, 101500)
	await waitFor(() => m.variables.tuner_frequency === '101.50 MHz', 2000, 'tuner refresh')
	await assert.rejects(run(m, 'tuner_tune', { tuning: 'direct', frequency: 'x' }), /not a frequency/)
	await run(m, 'tuner_preset', { zone: 'main', mode: 'recall', num: 2 })
	await waitFor(() => m.variables.tuner_preset === 2, 2000, 'preset 2')
	assert.equal(feedback(m, 'tuner_preset_active', { num: 2 }), true)
	await run(m, 'tuner_preset', { zone: 'main', mode: 'next' })
	await waitFor(() => m.variables.tuner_preset === 3, 2000, 'preset 3')
	await run(m, 'tuner_band', { band: 'dab' })
	assert.equal(fake.state.tuner.band, 'dab')
	assert.equal(feedback(m, 'tuner_band', { band: 'dab' }), true)
	await waitFor(() => m.variables.tuner_station === 'NRK MP3', 2000, 'DAB station')
	await run(m, 'tuner_tune', { tuning: 'up' })
	assert.ok(fake.log.some((e) => e.path?.endsWith('tuner/setDabService?dir=next')))
	await run(m, 'tuner_band', { band: 'fm' })
})

await step('IR code, custom request, re-read', async () => {
	await assert.rejects(run(m, 'send_ir', { code: '12' }), /not an 8-digit/)
	await run(m, 'send_ir', { code: '7a1d7e81' })
	assert.ok(fake.log.some((e) => e.path?.endsWith('sendIrCode?code=7A1D7E81')))
	await run(m, 'custom_request', { path: 'main/setVolume?volume=50' })
	assert.equal(fake.state.main.volume, 50)
	await assert.rejects(run(m, 'custom_request', { path: 'main/doesNotExist' }), /does not support/)
	const before = m.definitionCalls.presets
	await run(m, 'refresh', {})
	await waitFor(() => m.definitionCalls.presets > before, 2000, 're-discovery')
})

await step('re-read while a cycle runs: one cycle at a time, one poll chain', async () => {
	let active = 0
	let most = 0
	const discover = m.discover.bind(m)
	m.discover = async (...args) => {
		active++
		most = Math.max(most, active)
		try {
			return await discover(...args)
		} finally {
			active--
		}
	}
	fake.delayStatusMs = 150
	const infoBefore = fake.log.filter((e) => e.path?.endsWith('system/getDeviceInfo')).length
	await run(m, 'refresh', {})
	await run(m, 'refresh', {})
	await sleep(20)
	await run(m, 'refresh', {})
	await waitFor(() => !m.cycling && m.discovered && !m.rediscoverRequested, 3000, 're-read done')
	fake.delayStatusMs = 0
	assert.equal(most, 1, 'never two cycles at once')
	const infoAfter = fake.log.filter((e) => e.path?.endsWith('system/getDeviceInfo')).length
	assert.ok(infoAfter - infoBefore >= 1 && infoAfter - infoBefore <= 2, `re-read ran ${infoAfter - infoBefore} times`)
	// a single poll chain: poll interval 300 ms gives about 4 reads of main in 1.2 s, two chains about 8
	await sleep(300)
	const before = fake.log.filter((e) => e.path === '/YamahaExtendedControl/v1/main/getStatus').length
	await sleep(1200)
	const reads = fake.log.filter((e) => e.path === '/YamahaExtendedControl/v1/main/getStatus').length - before
	assert.ok(reads <= 6, `${reads} status reads in 1.2 s`)
	m.discover = discover
})

await step('a poll answer older than a write is ignored', async () => {
	await run(m, 'mute', { zone: 'main', state: 'on' })
	fake.state.main.mute = false // pretend the receiver still reported the old value
	await m.readZone('main', Date.now() - 1000)
	assert.equal(m.zoneStatus('main').mute, true)
	fake.state.main.mute = true
})

await step('UDP events update state without waiting for a poll', async () => {
	await m.configUpdated(baseConfig(port, { pollInterval: 0 }))
	await waitFor(() => m.status === 'ok' && m.discovered, 3000, 'reconnect')
	await sleep(50)
	const polls = fake.log.length
	fake.state.main.volume = 90
	fake.state.main.actual_volume.value = -35.5
	await fake.sendEvent({ main: { volume: 90, status_updated: true } })
	await waitFor(() => m.variables.main_volume === 90, 1000, 'volume from event')
	await waitFor(() => m.variables.main_volume_display === '-35.5 dB', 1000, 'display from refresh')
	fake.state.func.party_mode = true
	await fake.sendEvent({ system: { func_status_updated: true } })
	await waitFor(() => m.variables.party_mode === true, 1000, 'func status from event')
	await fake.sendEvent({ netusb: { play_time: 61 } })
	await waitFor(() => m.variables.netusb_play_time === '1:01', 1000, 'play time from event')
	await fake.sendRaw('not json')
	await fake.sendEvent({ device_id: 'OTHERDEVICE', main: { volume: 5 } })
	await sleep(100)
	assert.equal(m.variables.main_volume, 90, 'events from another device are ignored')
	assert.ok(m.eventCount >= 3)
	assert.ok(fake.log.length - polls < 10, 'no regular polling with interval 0')
	assert.ok(m.pollTimer, 'keep-alive timer for the event subscription')
})

await step('events off: no X-AppPort header', async () => {
	await m.configUpdated(baseConfig(port, { events: false }))
	await waitFor(() => m.status === 'ok' && m.discovered, 3000, 'reconnect')
	const last = fake.log.filter((e) => e.path).at(-1)
	assert.equal(last.appPort, undefined)
	assert.equal(m.variables.events, 'off')
})

await step('UDP port in use: warning, polling keeps working', async () => {
	const blocker = dgram.createSocket('udp4')
	const busy = await new Promise((r) => blocker.bind(0, () => r(blocker.address().port)))
	await m.configUpdated(baseConfig(port, { eventPort: busy }))
	await waitFor(() => m.status === 'ok', 3000, 'ok without events')
	assert.match(m.variables.events, /^failed/)
	assert.ok(m.logs.some(([l, t]) => l === 'warn' && /Could not open UDP port/.test(t)))
	blocker.close()
})

await step('stale feedbacks are rechecked when state changes', async () => {
	await m.configUpdated(baseConfig(port))
	await waitFor(() => m.status === 'ok' && m.discovered, 3000, 'reconnect')
	const before = m.feedbackCheckCount
	fake.state.zone2.mute = true
	await waitFor(() => m.variables.zone2_mute === true, 2000, 'poll picks up remote change')
	assert.ok(m.feedbackCheckCount > before)
})

await step('destroy leaves no timers or sockets', async () => {
	await m.destroy()
	assert.equal(m.pollTimer, null)
	assert.equal(m.refreshTimers.size, 0)
	assert.equal(m.listener, null)
	assert.equal(m.client, null)
})

// ------------------------------------------------------------------- error cases

await step('older API (< 1.17): volume up/down sent as an absolute value', async () => {
	const old = createFakeReceiver({ apiVersion: 1.12 })
	const p = await old.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(() => i.status === 'ok' && i.discovered, 3000, 'ok')
	await run(i, 'volume_step', { zone: 'main', direction: 'up', steps: 3 })
	assert.equal(old.state.main.volume, 63)
	assert.ok(old.log.some((e) => e.path?.endsWith('setVolume?volume=63')))
	await i.destroy()
	await old.close()
})

await step('RX-V781 style: names from the XML protocol win over "Room"', async () => {
	const rx = createFakeReceiver({
		zoneTexts: ['Room', 'Room'],
		legacy: {
			zones: { Main_Zone: 'Stue', Zone_2: 'Sove' },
			inputs: {
				PHONO: 'PHONO',
				HDMI_1: 'CD:2',
				HDMI_2: 'CD',
				HDMI_3: 'BD/DVD',
				HDMI_4: 'MBox Meson Ref',
				HDMI_5: 'HDMI5',
				V_AUX: 'V-AUX',
				AUDIO_1: 'AUDIO1',
				USB: 'USB',
			},
		},
	})
	const p = await rx.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(() => i.status === 'ok' && i.discovered, 3000, 'ok')
	assert.equal(i.variables.main_name, 'Stue')
	assert.equal(i.variables.zone2_name, 'Sove')
	assert.equal(i.varDefs.main_power.name, 'Stue: power (on/standby)')
	assert.deepEqual(
		i.zoneChoices().map((c) => c.label),
		['Stue', 'Sove'],
	)
	assert.equal(i.variables.main_input_name, 'CD:2', 'renamed input beats input_text "Apple TV"')
	const inputs = i.actionDefs.input.options.find((o) => o.id === 'input').choices
	assert.equal(inputs.find((c) => c.id === 'hdmi3').label, 'BD/DVD')
	assert.equal(inputs.find((c) => c.id === 'hdmi2').label, 'CD')
	assert.equal(i.presets.main_input_hdmi3.style.text, 'BD/DVD')
	assert.equal(i.presets.main_power.style.text, 'Stue\\nPOWER')
	assert.ok(i.logs.some(([l, t]) => l === 'info' && /main = Stue, zone2 = Sove/.test(t)))
	validateDefinitions(i)
	await i.destroy()
	await rx.close()
})

await step('same YXC name on every zone and no XML protocol: Main / Zone 2', async () => {
	const rx = createFakeReceiver({ zoneTexts: ['Room', 'Room'] })
	const p = await rx.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(() => i.status === 'ok' && i.discovered, 3000, 'ok')
	assert.equal(i.variables.main_name, 'Main')
	assert.equal(i.variables.zone2_name, 'Zone 2')
	assert.equal(i.legacyUnsupported, true, 'XML protocol not asked again')
	await i.destroy()
	await rx.close()
})

await step('receiver starting up: Connecting, then OK', async () => {
	const boot = createFakeReceiver({ initializing: 1 })
	const p = await boot.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(
		() => i.statuses.some(([s, t]) => s === 'connecting' && /starting up/.test(t ?? '')),
		2000,
		'starting up',
	)
	await waitFor(() => i.status === 'ok', 7000, 'ok after retry')
	await i.destroy()
	await boot.close()
})

await step('not a YXC device (404): BadConfig with a clear message', async () => {
	const other = createFakeReceiver({ notYxc: true })
	const p = await other.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(() => i.status === 'bad_config', 2000, 'bad config')
	assert.match(i.statusMessage, /not with the Yamaha Extended Control API/)
	await i.destroy()
	await other.close()
})

await step('something else answers (not JSON): UnknownError', async () => {
	const other = createFakeReceiver({ garbage: true })
	const p = await other.listen()
	const i = await makeInstance(baseConfig(p, { events: false }))
	await waitFor(() => i.status === 'unknown_error', 2000, 'unknown error')
	assert.match(i.statusMessage, /not JSON/)
	await i.destroy()
	await other.close()
})

await step('unreachable: ConnectionFailure with Network Standby hint, retry timer', async () => {
	const srv = http.createServer()
	const p = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)))
	await new Promise((r) => srv.close(r))
	const i = await makeInstance(baseConfig(p))
	await waitFor(() => i.status === 'connection_failure', 2000, 'connection failure')
	assert.match(i.statusMessage, /Network Standby/)
	assert.ok(i.pollTimer, 'retry scheduled')
	await assert.rejects(run(i, 'power', { zone: 'main' }), /No answer from the receiver/)
	const warns = i.logs.filter(([l]) => l === 'warn').length
	await i.destroy()
	assert.ok(warns <= 2, 'status message logged once, not per retry')
})

await step('timeout: a receiver that never answers', async () => {
	const hang = http.createServer(() => {})
	const p = await new Promise((r) => hang.listen(0, '127.0.0.1', () => r(hang.address().port)))
	const i = await makeInstance(baseConfig(p, { timeout: 500, events: false }))
	await waitFor(() => i.status === 'connection_failure', 2000, 'timeout failure')
	assert.match(i.statusMessage, /no answer within 0.5 s/)
	await i.destroy()
	hang.closeAllConnections()
	await new Promise((r) => hang.close(r))
})

await fake.close()
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
// Everything should be closed now; if the process is still alive after 3 s, something leaked.
setTimeout(() => {
	console.log('✘ process did not exit: a timer or socket was left open')
	process.exit(1)
}, 3000).unref()
