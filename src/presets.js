import { LEVELS, SYSTEM_SWITCHES, ZONE_SWITCHES } from './model.js'

const DARK = 0x000000
const WHITE = 0xffffff
const BLACK = 0x000000
const GREEN = 0x00a000
const RED = 0xcc0000
const BLUE = 0x0050c8
const ORANGE = 0xff8c00
const GREY = 0x303030

const SHORT_SWITCH = {
	pure_direct: 'PURE\\nDIRECT',
	direct: 'DIRECT',
	enhancer: 'ENHANCER',
	surround_3d: '3D\\nSURROUND',
	clear_voice: 'CLEAR\\nVOICE',
	bass_extension: 'BASS\\nEXT',
}
const SHORT_SYSTEM = {
	speaker_a: 'SPEAKER\\nA',
	speaker_b: 'SPEAKER\\nB',
	hdmi_out_1: 'HDMI\\nOUT 1',
	hdmi_out_2: 'HDMI\\nOUT 2',
	hdmi_out_3: 'HDMI\\nOUT 3',
	party_mode: 'PARTY',
	auto_power_standby: 'AUTO\\nSTANDBY',
}

const safe = (s) =>
	String(s)
		.toLowerCase()
		.replace(/[^a-z0-9_]/g, '_')
const act = (actionId, options = {}) => ({ actionId, options })
const fb = (feedbackId, options, style) => ({ feedbackId, options, style })

function preset(name, text, down, feedbacks = [], { size = '14', bgcolor = DARK, color = WHITE } = {}) {
	return {
		type: 'simple',
		name,
		style: { text, size, color, bgcolor },
		steps: [{ down, up: [] }],
		feedbacks,
	}
}

export function UpdatePresets(self) {
	const label = self.label || 'yxc'
	const v = (id) => `$(${label}:${id})`
	const presets = {}
	const structure = []
	const add = (key, p) => {
		presets[key] = p
		return key
	}
	const groups = (fn) =>
		self.features.zones
			.map((zf) => {
				const keys = fn(zf).filter(Boolean)
				return keys.length ? { id: zf.id, type: 'simple', name: self.zoneName(zf.id), presets: keys } : null
			})
			.filter(Boolean)
	const section = (id, name, definitions, description) => {
		if (definitions.length) structure.push({ id, name, ...(description ? { description } : {}), definitions })
	}

	// Power
	section(
		'power',
		'Power',
		groups((zf) => {
			const z = zf.id
			const on = [fb('power_on', { zone: z }, { bgcolor: GREEN, color: WHITE })]
			return [
				add(
					`${z}_power`,
					preset(
						`${self.zoneName(z)}: power toggle`,
						`${self.zoneName(z)}\\nPOWER`,
						[act('power', { zone: z, state: 'toggle' })],
						on,
					),
				),
				add(
					`${z}_power_on`,
					preset(`${self.zoneName(z)}: on`, 'ON', [act('power', { zone: z, state: 'on' })], on, { size: '18' }),
				),
				add(
					`${z}_standby`,
					preset(`${self.zoneName(z)}: standby`, 'STANDBY', [act('power', { zone: z, state: 'standby' })], []),
				),
				add(
					`${z}_sleep`,
					preset(
						`${self.zoneName(z)}: sleep timer`,
						`SLEEP\\n${v(`${z}_sleep`)}`,
						[act('sleep', { zone: z, sleep: 'cycle' })],
						[fb('sleep_active', { zone: z }, { bgcolor: ORANGE, color: BLACK })],
					),
				),
			]
		}),
	)

	// Volume
	section(
		'volume',
		'Volume',
		groups((zf) => {
			const z = zf.id
			const muted = [fb('muted', { zone: z }, { bgcolor: RED, color: WHITE })]
			return [
				add(
					`${z}_vol_up`,
					preset(
						`${self.zoneName(z)}: volume up`,
						'VOL +',
						[act('volume_step', { zone: z, direction: 'up', steps: 2 })],
						[],
						{ size: '18' },
					),
				),
				add(
					`${z}_vol_down`,
					preset(
						`${self.zoneName(z)}: volume down`,
						'VOL −',
						[act('volume_step', { zone: z, direction: 'down', steps: 2 })],
						[],
						{ size: '18' },
					),
				),
				add(
					`${z}_mute`,
					preset(`${self.zoneName(z)}: mute`, 'MUTE', [act('mute', { zone: z, state: 'toggle' })], muted, {
						size: '18',
					}),
				),
				add(
					`${z}_vol_show`,
					preset(`${self.zoneName(z)}: volume display`, `VOL\\n${v(`${z}_volume_display`)}`, [], muted),
				),
			]
		}),
	)

	// Inputs
	section(
		'inputs',
		'Inputs',
		groups((zf) =>
			zf.inputs.map((id) =>
				add(
					`${zf.id}_input_${safe(id)}`,
					preset(
						`${self.zoneName(zf.id)}: ${self.inputName(id)}`,
						self.inputName(id),
						[act('input', { zone: zf.id, input: id, power_on: true, no_autoplay: false })],
						[fb('input_active', { zone: zf.id, input: id, when_on: true }, { bgcolor: BLUE, color: WHITE })],
						{ size: 'auto' },
					),
				),
			),
		),
		'One button per input. It lights while the input is selected and the zone is on.',
	)

	// Sound programs
	section(
		'programs',
		'Sound programs',
		groups((zf) =>
			zf.programs.map((id) =>
				add(
					`${zf.id}_program_${safe(id)}`,
					preset(
						`${self.zoneName(zf.id)}: ${self.programName(id)}`,
						self.programName(id),
						[act('sound_program', { zone: zf.id, program: id })],
						[fb('sound_program_active', { zone: zf.id, program: id, when_on: true }, { bgcolor: BLUE, color: WHITE })],
						{ size: 'auto' },
					),
				),
			),
		),
	)

	// Sound settings
	section(
		'sound',
		'Sound settings',
		groups((zf) => {
			const z = zf.id
			const keys = []
			for (const key of Object.keys(ZONE_SWITCHES)) {
				if (!zf.func.has(key)) continue
				keys.push(
					add(
						`${z}_switch_${key}`,
						preset(
							`${self.zoneName(z)}: ${ZONE_SWITCHES[key].label}`,
							SHORT_SWITCH[key],
							[act('zone_switch', { zone: z, feature: key, state: 'toggle' })],
							[fb('zone_switch_on', { zone: z, feature: key }, { bgcolor: ORANGE, color: BLACK })],
						),
					),
				)
			}
			const levelPair = (key, short) => {
				if (!zf.func.has(key) && !(key === 'bass' || key === 'treble' ? zf.func.has('tone_control') : false)) return
				const varId = `${z}_${key}`
				for (const [dir, sign] of [
					['decrease', '−'],
					['increase', '+'],
				]) {
					keys.push(
						add(
							`${z}_${key}_${dir}`,
							preset(
								`${self.zoneName(z)}: ${LEVELS[key].label} ${dir}`,
								`${short} ${sign}\\n${v(varId)}`,
								[act('level', { zone: z, parameter: key, operation: dir, value: 1 })],
								[],
							),
						),
					)
				}
			}
			levelPair('subwoofer_volume', 'SUB')
			levelPair('dialogue_level', 'DIALOG')
			levelPair('bass', 'BASS')
			levelPair('treble', 'TREBLE')
			return keys
		}),
	)

	// Scenes
	section(
		'scenes',
		'Scenes',
		groups((zf) => {
			if (!zf.func.has('scene') || zf.sceneNum < 1) return []
			return Array.from({ length: zf.sceneNum }, (_, i) =>
				add(
					`${zf.id}_scene_${i + 1}`,
					preset(
						`${self.zoneName(zf.id)}: scene ${i + 1}`,
						`SCENE\\n${i + 1}`,
						[act('scene', { zone: zf.id, num: i + 1 })],
						[],
					),
				),
			)
		}),
	)

	// Network / USB
	if (self.features.netusb) {
		const playing = (state, colour) => [
			fb('playback_state', { source: 'netusb', state }, { bgcolor: colour, color: WHITE }),
		]
		const keys = [
			add(
				'netusb_play_pause',
				preset(
					'Play/pause',
					'PLAY\\nPAUSE',
					[act('netusb_playback', { playback: 'play_pause' })],
					playing('play', GREEN),
				),
			),
			add('netusb_stop', preset('Stop', 'STOP', [act('netusb_playback', { playback: 'stop' })], [], { size: '18' })),
			add(
				'netusb_previous',
				preset('Previous track', '⏮', [act('netusb_playback', { playback: 'previous' })], [], { size: '24' }),
			),
			add('netusb_next', preset('Next track', '⏭', [act('netusb_playback', { playback: 'next' })], [], { size: '24' })),
			add(
				'netusb_repeat',
				preset('Repeat', `REPEAT\\n${v('netusb_repeat')}`, [act('netusb_toggle', { what: 'repeat' })], []),
			),
			add(
				'netusb_shuffle',
				preset('Shuffle', `SHUFFLE\\n${v('netusb_shuffle')}`, [act('netusb_toggle', { what: 'shuffle' })], []),
			),
			add(
				'netusb_now_playing',
				preset('Now playing', `${v('netusb_artist')}\\n${v('netusb_track')}`, [], playing('play', GREY), {
					size: 'auto',
				}),
			),
			add('netusb_time', preset('Elapsed time', v('netusb_time'), [], [])),
		]
		section('netusb', 'Network/USB playback', keys)
		const presetCount = Math.min(8, self.features.netusb.presetNum || 8)
		section(
			'netusb_presets',
			'Network/USB favourites',
			Array.from({ length: presetCount }, (_, i) =>
				add(
					`netusb_preset_${i + 1}`,
					preset(`Favourite ${i + 1}`, `FAV\\n${i + 1}`, [act('netusb_preset', { zone: 'main', num: i + 1 })], []),
				),
			),
			'Recall the favourites stored in the MusicCast app, in the main zone.',
		)
	}

	// Tuner
	if (self.features.tuner) {
		const func = self.features.tuner.func
		const bands = ['fm', 'am', 'dab'].filter((b) => (func.size ? func.has(b) : b !== 'dab'))
		const keys = bands.map((band) =>
			add(
				`tuner_band_${band}`,
				preset(
					`Band ${band.toUpperCase()}`,
					band.toUpperCase(),
					[act('tuner_band', { band })],
					[fb('tuner_band', { band }, { bgcolor: BLUE, color: WHITE })],
					{ size: '18' },
				),
			),
		)
		keys.push(
			add(
				'tuner_search_down',
				preset('Search down', 'SEEK\\n−', [act('tuner_tune', { tuning: 'auto_down', frequency: '' })], []),
			),
			add(
				'tuner_search_up',
				preset('Search up', 'SEEK\\n+', [act('tuner_tune', { tuning: 'auto_up', frequency: '' })], []),
			),
			add(
				'tuner_preset_previous',
				preset('Previous preset', 'PRESET\\n−', [act('tuner_preset', { zone: 'main', mode: 'previous', num: 1 })], []),
			),
			add(
				'tuner_preset_next',
				preset('Next preset', 'PRESET\\n+', [act('tuner_preset', { zone: 'main', mode: 'next', num: 1 })], []),
			),
			add(
				'tuner_display',
				preset('Station', `${v('tuner_station')}\\n${v('tuner_frequency')}`, [], [], { size: 'auto' }),
			),
		)
		section('tuner', 'Tuner', keys)
		const presetCount = Math.min(8, self.features.tuner.presetNum || 8)
		section(
			'tuner_presets',
			'Tuner presets',
			Array.from({ length: presetCount }, (_, i) =>
				add(
					`tuner_preset_${i + 1}`,
					preset(
						`Tuner preset ${i + 1}`,
						`P${i + 1}`,
						[act('tuner_preset', { zone: 'main', mode: 'recall', num: i + 1 })],
						[fb('tuner_preset_active', { num: i + 1 }, { bgcolor: BLUE, color: WHITE })],
						{ size: '18' },
					),
				),
			),
		)
	}

	// CD
	if (self.features.hasCd) {
		section('cd', 'CD', [
			add(
				'cd_play_pause',
				preset(
					'CD play/pause',
					'CD\\nPLAY',
					[act('cd_playback', { playback: 'play_pause' })],
					[fb('playback_state', { source: 'cd', state: 'play' }, { bgcolor: GREEN, color: WHITE })],
				),
			),
			add('cd_stop', preset('CD stop', 'CD\\nSTOP', [act('cd_playback', { playback: 'stop' })], [])),
			add('cd_previous', preset('CD previous', 'CD\\n⏮', [act('cd_playback', { playback: 'previous' })], [])),
			add('cd_next', preset('CD next', 'CD\\n⏭', [act('cd_playback', { playback: 'next' })], [])),
			add('cd_tray', preset('CD tray', 'CD\\nTRAY', [act('cd_playback', { playback: 'toggle_tray' })], [])),
			add('cd_display', preset('CD track', `TRACK ${v('cd_track_number')}\\n${v('cd_time')}`, [], [])),
		])
	}

	// System
	const sysKeys = []
	for (const key of Object.keys(SYSTEM_SWITCHES)) {
		if (!(self.features.systemFunc.has(key) || (self.funcStatus && key in self.funcStatus))) continue
		sysKeys.push(
			add(
				`system_${key}`,
				preset(
					SYSTEM_SWITCHES[key].label,
					SHORT_SYSTEM[key],
					[act('system_switch', { feature: key, state: 'toggle' })],
					[fb('system_switch_on', { feature: key }, { bgcolor: GREEN, color: WHITE })],
				),
			),
		)
	}
	if (self.features.systemFunc.has('dimmer') || (self.funcStatus && 'dimmer' in self.funcStatus)) {
		sysKeys.push(
			add(
				'system_dimmer',
				preset('Dimmer', `DIMMER\\n${v('dimmer')}`, [act('dimmer', { mode: 'next', value: -1 })], []),
			),
		)
	}
	section('system', 'System', sysKeys)

	// Menu navigation (main zone)
	const main = self.zoneFeatures('main')
	if (main && (main.func.has('cursor') || main.func.has('menu'))) {
		const keys = []
		if (main.func.has('cursor')) {
			for (const [cursor, text] of [
				['up', '▲'],
				['down', '▼'],
				['left', '◀'],
				['right', '▶'],
				['select', 'ENTER'],
				['return', 'RETURN'],
			]) {
				if (main.cursors.length && !main.cursors.includes(cursor)) continue
				keys.push(
					add(
						`menu_cursor_${cursor}`,
						preset(`Cursor ${cursor}`, text, [act('cursor', { zone: 'main', cursor })], [], { size: '18' }),
					),
				)
			}
		}
		if (main.func.has('menu')) {
			for (const [menu, text] of [
				['on_screen', 'ON\\nSCREEN'],
				['option', 'OPTION'],
				['top_menu', 'TOP\\nMENU'],
				['home', 'HOME'],
			]) {
				if (main.menus.length && !main.menus.includes(menu)) continue
				keys.push(add(`menu_key_${menu}`, preset(`Menu ${menu}`, text, [act('menu', { zone: 'main', menu })], [])))
			}
		}
		section('menu', 'Menu navigation', keys)
	}

	self.setPresetDefinitions(structure, presets)
}
