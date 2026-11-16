import { SYSTEM_SWITCHES, ZONE_SWITCHES, tunerPreset } from './model.js'

export const FEEDBACK_IDS = [
	'power_on',
	'muted',
	'input_active',
	'sound_program_active',
	'zone_switch_on',
	'system_switch_on',
	'volume_compare',
	'sleep_active',
	'playback_state',
	'tuner_band',
	'tuner_preset_active',
]

const BLACK = 0x000000
const WHITE = 0xffffff
const GREEN = 0x00a000
const RED = 0xcc0000
const BLUE = 0x0050c8
const ORANGE = 0xff8c00

export function UpdateFeedbacks(self) {
	const zone = { type: 'dropdown', id: 'zone', label: 'Zone', default: 'main', choices: self.zoneChoices() }
	const inputChoices = self.inputChoices()
	const programChoices = self.programChoices()
	const whenOn = { type: 'checkbox', id: 'when_on', label: 'Only while the zone is on', default: true }

	self.setFeedbackDefinitions({
		power_on: {
			type: 'boolean',
			name: 'Zone is on',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [zone],
			callback: ({ options }) => self.zoneStatus(options.zone).power === 'on',
		},
		muted: {
			type: 'boolean',
			name: 'Zone is muted',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [zone],
			callback: ({ options }) => self.zoneStatus(options.zone).mute === true,
		},
		input_active: {
			type: 'boolean',
			name: 'Input is selected',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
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
				whenOn,
			],
			callback: ({ options }) => {
				const st = self.zoneStatus(options.zone)
				if (options.when_on && st.power !== 'on') return false
				return st.input === options.input
			},
		},
		sound_program_active: {
			type: 'boolean',
			name: 'Sound program is selected',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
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
				whenOn,
			],
			callback: ({ options }) => {
				const st = self.zoneStatus(options.zone)
				if (options.when_on && st.power !== 'on') return false
				return st.sound_program === options.program
			},
		},
		zone_switch_on: {
			type: 'boolean',
			name: 'Pure Direct, Enhancer, 3D Surround … is on',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'feature',
					label: 'Setting',
					default: 'pure_direct',
					choices: Object.entries(ZONE_SWITCHES).map(([id, s]) => ({ id, label: s.label })),
				},
			],
			callback: ({ options }) => self.zoneStatus(options.zone)[options.feature] === true,
		},
		system_switch_on: {
			type: 'boolean',
			name: 'Speaker A/B, HDMI out, party mode is on',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{
					type: 'dropdown',
					id: 'feature',
					label: 'Setting',
					default: 'speaker_a',
					choices: Object.entries(SYSTEM_SWITCHES).map(([id, s]) => ({ id, label: s.label })),
				},
			],
			callback: ({ options }) => self.funcStatus?.[options.feature] === true,
		},
		volume_compare: {
			type: 'boolean',
			name: 'Volume compared to a value',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [
				zone,
				{
					type: 'dropdown',
					id: 'unit',
					label: 'Unit',
					default: 'percent',
					choices: [
						{ id: 'percent', label: 'Percent' },
						{ id: 'steps', label: 'Receiver steps' },
						{ id: 'db', label: 'dB' },
					],
				},
				{
					type: 'dropdown',
					id: 'op',
					label: 'Is',
					default: 'gte',
					choices: [
						{ id: 'gte', label: 'at or above' },
						{ id: 'lte', label: 'at or below' },
						{ id: 'eq', label: 'equal to' },
					],
				},
				{ type: 'number', id: 'value', label: 'Value', default: 70, min: -100, max: 1000, step: 0.5 },
			],
			callback: ({ options }) => {
				const info = self.volumeInfo(options.zone)
				const v = options.unit === 'steps' ? info.raw : options.unit === 'db' ? info.db : info.percent
				if (v === null || v === undefined) return false
				const target = Number(options.value)
				if (options.op === 'lte') return v <= target
				if (options.op === 'eq') return Math.abs(v - target) < 0.01
				return v >= target
			},
		},
		sleep_active: {
			type: 'boolean',
			name: 'Sleep timer is running',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [zone],
			callback: ({ options }) => Number(self.zoneStatus(options.zone).sleep) > 0,
		},
		playback_state: {
			type: 'boolean',
			name: 'Playback state (Network/USB or CD)',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{
					type: 'dropdown',
					id: 'source',
					label: 'Source',
					default: 'netusb',
					choices: [
						{ id: 'netusb', label: 'Network/USB' },
						{ id: 'cd', label: 'CD' },
					],
				},
				{
					type: 'dropdown',
					id: 'state',
					label: 'State',
					default: 'play',
					choices: [
						{ id: 'play', label: 'Playing' },
						{ id: 'pause', label: 'Paused' },
						{ id: 'stop', label: 'Stopped' },
					],
				},
			],
			callback: ({ options }) => {
				const info = options.source === 'cd' ? self.cd : self.netusb
				return info?.playback === options.state
			},
		},
		tuner_band: {
			type: 'boolean',
			name: 'Tuner band',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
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
			callback: ({ options }) => self.tuner?.band === options.band,
		},
		tuner_preset_active: {
			type: 'boolean',
			name: 'Tuner preset is playing',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
			options: [{ type: 'number', id: 'num', label: 'Preset number', default: 1, min: 1, max: 99 }],
			callback: ({ options }) => tunerPreset(self.tuner) === Number(options.num),
		},
	})
}
