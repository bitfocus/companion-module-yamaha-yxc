import { LEVELS, SYSTEM_SWITCHES, ZONE_SWITCHES, clampToRange, parseFrequency, rangeFor } from './model.js'

const ON_OFF_TOGGLE = [
	{ id: 'toggle', label: 'Toggle' },
	{ id: 'on', label: 'On' },
	{ id: 'off', label: 'Off' },
]
const SLEEP_STEPS = [0, 30, 60, 90, 120]
const DEFAULT_CURSORS = ['up', 'down', 'left', 'right', 'select', 'return']
const DEFAULT_MENUS = [
	'on_screen',
	'top_menu',
	'menu',
	'option',
	'display',
	'help',
	'home',
	'mode',
	'red',
	'green',
	'yellow',
	'blue',
]
const PLAYBACK = [
	{ id: 'play_pause', label: 'Play/pause' },
	{ id: 'play', label: 'Play' },
	{ id: 'pause', label: 'Pause' },
	{ id: 'stop', label: 'Stop' },
	{ id: 'previous', label: 'Previous track' },
	{ id: 'next', label: 'Next track' },
	{ id: 'fast_reverse_start', label: 'Rewind: start' },
	{ id: 'fast_reverse_end', label: 'Rewind: stop' },
	{ id: 'fast_forward_start', label: 'Fast forward: start' },
	{ id: 'fast_forward_end', label: 'Fast forward: stop' },
]

function resolveSwitch(state, current) {
	if (state === 'toggle') return current !== true
	return state === 'on'
}

const label = (id) =>
	id
		.split('_')
		.map((w) => w[0].toUpperCase() + w.slice(1))
		.join(' ')

export function UpdateActions(self) {
	const zone = { type: 'dropdown', id: 'zone', label: 'Zone', default: 'main', choices: self.zoneChoices() }
	const inputChoices = self.inputChoices()
	const programChoices = self.programChoices()
	const main = self.zoneFeatures('main')
	const cursorChoices = (main?.cursors.length ? main.cursors : DEFAULT_CURSORS).map((id) => ({ id, label: label(id) }))
	const menuChoices = (main?.menus.length ? main.menus : DEFAULT_MENUS).map((id) => ({ id, label: label(id) }))

	self.setActionDefinitions({
		power: {
			name: 'Power',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'state',
					label: 'State',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'standby', label: 'Standby' },
					],
				},
			],
			callback: async ({ options }) => {
				const z = options.zone
				const current = self.zoneStatus(z).power
				await self.send(z, 'setPower', { power: options.state })
				const next = options.state === 'toggle' ? (current === 'on' ? 'standby' : 'on') : options.state
				self.patchZone(z, { power: next })
			},
		},

		volume_set: {
			name: 'Volume: set',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'unit',
					label: 'Unit',
					default: 'percent',
					choices: [
						{ id: 'percent', label: 'Percent of the range (0–100)' },
						{ id: 'steps', label: 'Receiver steps (as shown in the volume variable)' },
						{ id: 'db', label: 'dB (receivers that report dB)' },
					],
				},
				{ type: 'number', id: 'value', label: 'Value', default: 30, min: -100, max: 1000, step: 0.5 },
			],
			callback: async ({ options }) => setVolume(self, options.zone, options.unit, Number(options.value)),
		},

		volume_step: {
			name: 'Volume: up/down',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'direction',
					label: 'Direction',
					default: 'up',
					choices: [
						{ id: 'up', label: 'Up' },
						{ id: 'down', label: 'Down' },
					],
				},
				{
					type: 'number',
					id: 'steps',
					label: 'Steps (on most AV receivers one step is 0.5 dB)',
					default: 2,
					min: 1,
					max: 20,
				},
			],
			callback: async ({ options }) => stepVolume(self, options.zone, options.direction, Number(options.steps) || 1),
		},

		mute: {
			name: 'Mute',
			options: [zone, { type: 'dropdown', id: 'state', label: 'Mute', default: 'toggle', choices: ON_OFF_TOGGLE }],
			callback: async ({ options }) => {
				const z = options.zone
				const enable = resolveSwitch(options.state, self.zoneStatus(z).mute)
				await self.send(z, 'setMute', { enable })
				self.patchZone(z, { mute: enable })
			},
		},

		input: {
			name: 'Input',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'input',
					label: 'Input',
					default: inputChoices[0]?.id ?? 'hdmi1',
					choices: inputChoices,
					allowCustom: true,
				},
				{ type: 'checkbox', id: 'power_on', label: 'Switch the zone on first', default: true },
				{
					type: 'checkbox',
					id: 'no_autoplay',
					label: 'Do not start playback automatically (network inputs)',
					default: false,
				},
			],
			callback: async ({ options }) => {
				const z = options.zone
				const input = String(options.input ?? '').trim()
				if (!input) throw new Error('Choose an input')
				if (options.power_on && self.zoneStatus(z).power !== 'on') {
					await self.send(z, 'setPower', { power: 'on' })
					self.patchZone(z, { power: 'on' })
				}
				await self.send(z, 'setInput', { input, mode: options.no_autoplay ? 'autoplay_disabled' : undefined })
				self.patchZone(z, { input, input_text: self.inputName(input) })
			},
		},

		sound_program: {
			name: 'Sound program (DSP)',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'program',
					label: 'Sound program',
					default: programChoices.some((c) => c.id === 'straight') ? 'straight' : (programChoices[0]?.id ?? 'straight'),
					choices: programChoices,
					allowCustom: true,
				},
			],
			callback: async ({ options }) => {
				const program = String(options.program ?? '').trim()
				if (!program) throw new Error('Choose a sound program')
				await self.send(options.zone, 'setSoundProgram', { program })
				self.patchZone(options.zone, { sound_program: program })
			},
		},

		zone_switch: {
			name: 'Pure Direct, Enhancer, 3D Surround …',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'feature',
					label: 'Setting',
					default: 'pure_direct',
					choices: Object.entries(ZONE_SWITCHES).map(([id, s]) => ({ id, label: s.label })),
				},
				{ type: 'dropdown', id: 'state', label: 'State', default: 'toggle', choices: ON_OFF_TOGGLE },
			],
			callback: async ({ options }) => {
				const def = ZONE_SWITCHES[options.feature]
				if (!def) throw new Error(`Unknown setting ${options.feature}`)
				const enable = resolveSwitch(options.state, self.zoneStatus(options.zone)[options.feature])
				await self.send(options.zone, def.command, { enable })
				self.patchZone(options.zone, { [options.feature]: enable })
			},
		},

		level: {
			name: 'Subwoofer, dialogue, balance, bass, treble',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'parameter',
					label: 'Setting',
					default: 'subwoofer_volume',
					choices: Object.entries(LEVELS).map(([id, l]) => ({ id, label: l.label })),
				},
				{
					type: 'dropdown',
					id: 'operation',
					label: 'Change',
					default: 'increase',
					choices: [
						{ id: 'increase', label: 'Increase by' },
						{ id: 'decrease', label: 'Decrease by' },
						{ id: 'set', label: 'Set to' },
					],
				},
				{ type: 'number', id: 'value', label: 'Value', default: 1, min: -100, max: 100, step: 0.5 },
			],
			callback: async ({ options }) =>
				setLevel(self, options.zone, options.parameter, options.operation, Number(options.value)),
		},

		sleep: {
			name: 'Sleep timer',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'sleep',
					label: 'Sleep',
					default: 'cycle',
					choices: [
						{ id: 'cycle', label: 'Next step (off → 30 → 60 → 90 → 120 → off)' },
						...SLEEP_STEPS.map((m) => ({ id: String(m), label: m === 0 ? 'Off' : `${m} min` })),
					],
				},
			],
			callback: async ({ options }) => {
				const z = options.zone
				let sleep
				if (options.sleep === 'cycle') {
					const current = Number(self.zoneStatus(z).sleep) || 0
					sleep = SLEEP_STEPS.find((m) => m > current) ?? 0
				} else {
					sleep = Number(options.sleep) || 0
				}
				await self.send(z, 'setSleep', { sleep })
				self.patchZone(z, { sleep })
			},
		},

		scene: {
			name: 'Scene',
			options: [zone, { type: 'number', id: 'num', label: 'Scene number', default: 1, min: 1, max: 12 }],
			callback: async ({ options }) => {
				const num = Math.round(Number(options.num))
				const max = self.zoneFeatures(options.zone)?.sceneNum ?? 0
				if (self.featuresFromDevice && max > 0 && num > max) {
					throw new Error(`${self.zoneName(options.zone)} has ${max} scenes`)
				}
				await self.send(options.zone, 'recallScene', { num })
			},
		},

		system_switch: {
			name: 'Speakers A/B, HDMI out, party mode',
			options: [
				{
					type: 'dropdown',
					id: 'feature',
					label: 'Setting',
					default: 'speaker_a',
					choices: Object.entries(SYSTEM_SWITCHES).map(([id, s]) => ({ id, label: s.label })),
				},
				{ type: 'dropdown', id: 'state', label: 'State', default: 'toggle', choices: ON_OFF_TOGGLE },
			],
			callback: async ({ options }) => {
				const def = SYSTEM_SWITCHES[options.feature]
				if (!def) throw new Error(`Unknown setting ${options.feature}`)
				const enable = resolveSwitch(options.state, self.funcStatus?.[options.feature])
				await self.send('system', def.command, { enable }, { refresh: 'func' })
				self.patchFunc({ [options.feature]: enable })
			},
		},

		dimmer: {
			name: 'Front display dimmer',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Change',
					default: 'next',
					choices: [
						{ id: 'next', label: 'Next level' },
						{ id: 'set', label: 'Set to' },
					],
				},
				{
					type: 'number',
					id: 'value',
					label: 'Level (-1 = auto)',
					default: -1,
					min: -1,
					max: 20,
					isVisibleExpression: "$(options:mode) == 'set'",
				},
			],
			callback: async ({ options }) => {
				const range = self.features.systemRanges.dimmer ?? rangeFor(null, 'dimmer')
				let value
				if (options.mode === 'next') {
					const current = Number(self.funcStatus?.dimmer ?? range.min)
					value = current + range.step > range.max ? range.min : current + range.step
				} else {
					value = clampToRange(Number(options.value), range)
				}
				await self.send('system', 'setDimmer', { value }, { refresh: 'func' })
				self.patchFunc({ dimmer: value })
			},
		},

		netusb_playback: {
			name: 'Network/USB: playback',
			options: [{ type: 'dropdown', id: 'playback', label: 'Command', default: 'play_pause', choices: PLAYBACK }],
			callback: async ({ options }) => {
				await self.send('netusb', 'setPlayback', { playback: options.playback }, { refresh: 'netusb' })
			},
		},

		netusb_toggle: {
			name: 'Network/USB: repeat or shuffle',
			options: [
				{
					type: 'dropdown',
					id: 'what',
					label: 'Toggle',
					default: 'repeat',
					choices: [
						{ id: 'repeat', label: 'Repeat (off → one → all)' },
						{ id: 'shuffle', label: 'Shuffle' },
					],
				},
			],
			callback: async ({ options }) => {
				const command = options.what === 'shuffle' ? 'toggleShuffle' : 'toggleRepeat'
				await self.send('netusb', command, undefined, { refresh: 'netusb' })
			},
		},

		netusb_preset: {
			name: 'Network/USB: recall favourite (preset)',
			options: [zone, { type: 'number', id: 'num', label: 'Preset number', default: 1, min: 1, max: 40 }],
			callback: async ({ options }) => {
				const num = Math.round(Number(options.num))
				await self.send('netusb', 'recallPreset', { zone: options.zone, num }, { refresh: [options.zone, 'netusb'] })
			},
		},

		tuner_preset: {
			name: 'Tuner: preset',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Preset',
					default: 'recall',
					choices: [
						{ id: 'recall', label: 'Recall number' },
						{ id: 'next', label: 'Next preset' },
						{ id: 'previous', label: 'Previous preset' },
					],
				},
				{
					type: 'number',
					id: 'num',
					label: 'Preset number',
					default: 1,
					min: 1,
					max: 99,
					isVisibleExpression: "$(options:mode) == 'recall'",
				},
			],
			callback: async ({ options }) => {
				const refresh = [options.zone, 'tuner']
				if (options.mode === 'recall') {
					const type = self.features.tuner?.presetType ?? 'common'
					const band = type === 'common' ? 'common' : (self.tuner?.band ?? 'fm')
					const num = Math.round(Number(options.num))
					await self.send('tuner', 'recallPreset', { zone: options.zone, band, num }, { refresh })
				} else {
					await self.send('tuner', 'switchPreset', { dir: options.mode }, { refresh })
				}
			},
		},

		tuner_band: {
			name: 'Tuner: band',
			options: [
				{
					type: 'dropdown',
					id: 'band',
					label: 'Band',
					default: 'fm',
					choices: [
						{ id: 'fm', label: 'FM' },
						{ id: 'am', label: 'AM' },
						{ id: 'dab', label: 'DAB' },
					],
				},
			],
			callback: async ({ options }) => {
				await self.send('tuner', 'setBand', { band: options.band }, { refresh: 'tuner' })
				self.tuner = { ...(self.tuner ?? {}), band: options.band }
				self.refreshState()
			},
		},

		tuner_tune: {
			name: 'Tuner: tune',
			options: [
				{
					type: 'dropdown',
					id: 'tuning',
					label: 'Tuning',
					default: 'auto_up',
					choices: [
						{ id: 'up', label: 'Step up (DAB: next service)' },
						{ id: 'down', label: 'Step down (DAB: previous service)' },
						{ id: 'auto_up', label: 'Search up' },
						{ id: 'auto_down', label: 'Search down' },
						{ id: 'direct', label: 'Frequency' },
					],
				},
				{
					type: 'textinput',
					id: 'frequency',
					label: 'Frequency (FM in MHz, for example 101.5; AM in kHz)',
					default: '',
					isVisibleExpression: "$(options:tuning) == 'direct'",
				},
			],
			callback: async ({ options }) => {
				const band = self.tuner?.band ?? 'fm'
				if (band === 'dab') {
					if (options.tuning === 'direct') throw new Error('Direct tuning works for FM and AM only')
					const dir = options.tuning.endsWith('down') ? 'previous' : 'next'
					await self.send('tuner', 'setDabService', { dir }, { refresh: 'tuner' })
					return
				}
				if (options.tuning === 'direct') {
					const num = parseFrequency(options.frequency, band)
					if (!num) throw new Error(`"${options.frequency}" is not a frequency`)
					await self.send('tuner', 'setFreq', { band, tuning: 'direct', num }, { refresh: 'tuner' })
				} else {
					await self.send('tuner', 'setFreq', { band, tuning: options.tuning }, { refresh: 'tuner' })
				}
			},
		},

		cd_playback: {
			name: 'CD: playback',
			options: [
				{
					type: 'dropdown',
					id: 'playback',
					label: 'Command',
					default: 'play_pause',
					choices: [...PLAYBACK.slice(0, 6), { id: 'toggle_tray', label: 'Open/close tray' }],
				},
			],
			callback: async ({ options }) => {
				if (options.playback === 'toggle_tray') await self.send('cd', 'toggleTray', undefined, { refresh: 'cd' })
				else await self.send('cd', 'setPlayback', { playback: options.playback }, { refresh: 'cd' })
			},
		},

		cursor: {
			name: 'Menu: cursor',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'cursor',
					label: 'Key',
					default: cursorChoices[0].id,
					choices: cursorChoices,
					allowCustom: true,
				},
			],
			callback: async ({ options }) => {
				await self.send(options.zone, 'controlCursor', { cursor: options.cursor })
			},
		},

		menu: {
			name: 'Menu: key',
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'menu',
					label: 'Key',
					default: menuChoices[0].id,
					choices: menuChoices,
					allowCustom: true,
				},
			],
			callback: async ({ options }) => {
				try {
					await self.send(options.zone, 'controlMenu', { menu: options.menu })
				} catch (err) {
					// The spec spells the command "controlMemu" in one place; try that before giving up.
					if (err.code !== 3) throw err
					await self.send(options.zone, 'controlMemu', { menu: options.menu })
				}
			},
		},

		send_ir: {
			name: 'Send IR code',
			options: [
				{ type: 'textinput', id: 'code', label: "IR code (8 hex digits, from Yamaha's IR code list)", default: '' },
			],
			callback: async ({ options }) => {
				const code = String(options.code ?? '').trim()
				if (!/^[0-9a-fA-F]{8}$/.test(code)) throw new Error(`"${code}" is not an 8-digit hex IR code`)
				await self.send('system', 'sendIrCode', { code: code.toUpperCase() })
			},
		},

		custom_request: {
			name: 'Custom request',
			options: [
				{
					type: 'textinput',
					id: 'path',
					label: 'Path after /YamahaExtendedControl/v1/ (for example main/setVolume?volume=up)',
					default: 'main/getStatus',
				},
			],
			callback: async ({ options }) => {
				const result = await self.sendRaw(options.path)
				self.log('info', `${options.path} → ${JSON.stringify(result).slice(0, 500)}`)
			},
		},

		refresh: {
			name: 'Re-read the receiver (features, names, status)',
			options: [],
			callback: async () => self.rediscover(),
		},
	})
}

async function setVolume(self, zone, unit, value) {
	if (!Number.isFinite(value)) throw new Error('Enter a volume value')
	const zf = self.zoneFeatures(zone)
	if (unit === 'db') {
		if (self.featuresFromDevice && !zf?.func.has('actual_volume')) {
			throw new Error(`${self.zoneName(zone)} does not take volume in dB on this receiver. Use percent or steps.`)
		}
		const range = zf?.ranges.actual_volume_db ?? { min: -80.5, max: 16.5, step: 0.5 }
		const db = clampToRange(value, range)
		try {
			await self.send(zone, 'setActualVolume', { mode: 'db', value: db })
		} catch (err) {
			// The spec's own example uses "volume=" instead of "value=".
			if (err.code !== 4) throw err
			await self.send(zone, 'setActualVolume', { mode: 'db', volume: db })
		}
		return
	}
	const range = rangeFor(zf, 'volume')
	const raw =
		unit === 'percent' ? range.min + (Math.min(100, Math.max(0, value)) / 100) * (range.max - range.min) : value
	const volume = clampToRange(raw, range)
	await self.send(zone, 'setVolume', { volume })
	self.patchZone(zone, { volume })
}

async function stepVolume(self, zone, direction, steps) {
	const range = rangeFor(self.zoneFeatures(zone), 'volume')
	const current = Number(self.zoneStatus(zone).volume)
	const api = Number(self.device.api_version) || 0
	const sign = direction === 'down' ? -1 : 1
	if (api === 0 || api >= 1.17) {
		// Native up/down (API 1.17+): the receiver does the arithmetic, so fast presses do not get lost.
		await self.send(zone, 'setVolume', { volume: direction === 'down' ? 'down' : 'up', step: steps })
	} else {
		if (!Number.isFinite(current)) throw new Error('Volume not known yet')
		await self.send(zone, 'setVolume', { volume: clampToRange(current + sign * steps * range.step, range) })
	}
	if (Number.isFinite(current))
		self.patchZone(zone, { volume: clampToRange(current + sign * steps * range.step, range) })
}

async function setLevel(self, zone, parameter, operation, value) {
	const def = LEVELS[parameter]
	if (!def) throw new Error(`Unknown setting ${parameter}`)
	if (!Number.isFinite(value)) throw new Error('Enter a value')
	const range = rangeFor(self.zoneFeatures(zone), def.range)
	const status = self.zoneStatus(zone)
	const current = Number(def.tone ? status.tone_control?.[parameter] : status[parameter])
	let target = value
	if (operation !== 'set') {
		if (!Number.isFinite(current)) throw new Error(`${def.label} not known yet`)
		target = current + (operation === 'decrease' ? -1 : 1) * Math.abs(value)
	}
	const v = clampToRange(target, range)
	if (def.tone) {
		const tone = {
			mode: 'manual',
			bass: Number(status.tone_control?.bass) || 0,
			treble: Number(status.tone_control?.treble) || 0,
			[parameter]: v,
		}
		await self.send(zone, 'setToneControl', tone)
		self.patchZone(zone, { tone_control: tone })
	} else {
		await self.send(zone, def.command, { [def.param]: v })
		self.patchZone(zone, { [parameter]: v })
	}
}
