// Parsing and formatting of YXC data (getFeatures, getNameText, status objects).

export const ZONE_IDS = ['main', 'zone2', 'zone3', 'zone4']
export const DEFAULT_ZONE_NAMES = { main: 'Main', zone2: 'Zone 2', zone3: 'Zone 3', zone4: 'Zone 4' }

/** Inputs that play through the Network/USB module when getFeatures does not say. */
const NETUSB_INPUTS = new Set([
	'server',
	'net_radio',
	'usb',
	'airplay',
	'spotify',
	'napster',
	'pandora',
	'siriusxm',
	'juke',
	'radiko',
	'qobuz',
	'tidal',
	'deezer',
	'mc_link',
	'bluetooth',
])

/** On/off settings per zone: getStatus key → set command. */
export const ZONE_SWITCHES = {
	pure_direct: { label: 'Pure Direct', command: 'setPureDirect' },
	direct: { label: 'Direct', command: 'setDirect' },
	enhancer: { label: 'Compressed Music Enhancer', command: 'setEnhancer' },
	surround_3d: { label: '3D Surround (Cinema DSP 3D)', command: 'set3dSurround' },
	clear_voice: { label: 'Clear Voice', command: 'setClearVoice' },
	bass_extension: { label: 'Bass Extension', command: 'setBassExtension' },
}

/** On/off settings for the whole unit: getFuncStatus key → set command. */
export const SYSTEM_SWITCHES = {
	speaker_a: { label: 'Speaker A', command: 'setSpeakerA' },
	speaker_b: { label: 'Speaker B', command: 'setSpeakerB' },
	hdmi_out_1: { label: 'HDMI OUT 1', command: 'setHdmiOut1' },
	hdmi_out_2: { label: 'HDMI OUT 2', command: 'setHdmiOut2' },
	hdmi_out_3: { label: 'HDMI OUT 3', command: 'setHdmiOut3' },
	party_mode: { label: 'Party mode', command: 'setPartyMode' },
	auto_power_standby: { label: 'Auto power standby', command: 'setAutoPowerStandby' },
}

/** Level settings per zone: id → how to read and write it. */
export const LEVELS = {
	subwoofer_volume: {
		label: 'Subwoofer trim',
		command: 'setSubwooferVolume',
		param: 'volume',
		range: 'subwoofer_volume',
	},
	dialogue_level: { label: 'Dialogue level', command: 'setDialogueLevel', param: 'value', range: 'dialogue_level' },
	dialogue_lift: { label: 'Dialogue lift', command: 'setDialogueLift', param: 'value', range: 'dialogue_lift' },
	balance: { label: 'Balance (negative = left)', command: 'setBalance', param: 'value', range: 'balance' },
	bass: { label: 'Tone: bass', tone: true, range: 'tone_control' },
	treble: { label: 'Tone: treble', tone: true, range: 'tone_control' },
}

export const DEFAULT_RANGES = {
	volume: { min: 0, max: 100, step: 1 },
	tone_control: { min: -12, max: 12, step: 1 },
	subwoofer_volume: { min: -12, max: 12, step: 1 },
	dialogue_level: { min: 0, max: 3, step: 1 },
	dialogue_lift: { min: 0, max: 5, step: 1 },
	balance: { min: -10, max: 10, step: 1 },
	dimmer: { min: -1, max: 4, step: 1 },
}

const WORDS = {
	hdmi: 'HDMI',
	av: 'AV',
	usb: 'USB',
	tv: 'TV',
	cd: 'CD',
	aux: 'AUX',
	bd: 'BD',
	dvd: 'DVD',
	dac: 'DAC',
	usa: 'USA',
	dab: 'DAB',
	fm: 'FM',
	am: 'AM',
	ch: 'ch',
	mc: 'MusicCast',
	net: 'Net',
	airplay: 'AirPlay',
	siriusxm: 'SiriusXM',
	tidal: 'TIDAL',
	v: 'V',
	'3d': '3D',
}

/** "hdmi1" → "HDMI 1", "net_radio" → "Net Radio", "2ch_stereo" → "2ch Stereo", "sci-fi" → "Sci-Fi". */
export function prettyId(id) {
	if (id === undefined || id === null || id === '') return ''
	return String(id)
		.split('_')
		.map((token) => {
			if (WORDS[token]) return WORDS[token]
			const num = /^([a-z]+)(\d+)$/.exec(token)
			if (num) return `${WORDS[num[1]] ?? cap(num[1])} ${num[2]}`
			return token
				.split('-')
				.map((t) => WORDS[t] ?? cap(t))
				.join('-')
		})
		.join(' ')
}

function cap(s) {
	return s ? s[0].toUpperCase() + s.slice(1) : s
}

function rangeMap(list) {
	const out = {}
	for (const r of Array.isArray(list) ? list : []) {
		if (r && r.id !== undefined && Number.isFinite(Number(r.min)) && Number.isFinite(Number(r.max))) {
			out[r.id] = { min: Number(r.min), max: Number(r.max), step: Number(r.step) > 0 ? Number(r.step) : 1 }
		}
	}
	return out
}

const set = (list) => new Set(Array.isArray(list) ? list.map(String) : [])
const list = (l) => (Array.isArray(l) ? l.map(String) : [])

/** Turn a getFeatures response into what the module needs. */
export function parseFeatures(json) {
	const system = json?.system ?? {}
	const inputs = new Map()
	for (const item of Array.isArray(system.input_list) ? system.input_list : []) {
		if (item?.id)
			inputs.set(String(item.id), { id: String(item.id), playInfoType: String(item.play_info_type ?? 'none') })
	}
	const zones = []
	for (const z of Array.isArray(json?.zone) ? json.zone : []) {
		if (!z?.id) continue
		zones.push({
			id: String(z.id),
			func: set(z.func_list),
			inputs: list(z.input_list),
			programs: list(z.sound_program_list),
			ranges: rangeMap(z.range_step),
			sceneNum: Number(z.scene_num) || 0,
			cursors: list(z.cursor_list),
			menus: list(z.menu_list),
			actualVolumeModes: list(z.actual_volume_mode_list),
			toneModes: list(z.tone_control_mode_list),
		})
	}
	if (zones.length === 0) zones.push(defaultZone('main'))
	const tuner = json?.tuner
		? {
				func: set(json.tuner.func_list),
				presetNum: Number(json.tuner.preset?.num) || 0,
				presetType: String(json.tuner.preset?.type ?? 'common'),
				ranges: rangeMap(json.tuner.range_step),
			}
		: null
	const netusb = json?.netusb
		? { func: set(json.netusb.func_list), presetNum: Number(json.netusb.preset?.num) || 0 }
		: null
	const types = [...inputs.values()].map((i) => i.playInfoType)
	return {
		systemFunc: set(system.func_list),
		zoneNum: Number(system.zone_num) || zones.length,
		inputs,
		systemRanges: rangeMap(system.range_step),
		zones,
		tuner:
			tuner ?? (types.includes('tuner') ? { func: new Set(), presetNum: 40, presetType: 'common', ranges: {} } : null),
		netusb: netusb ?? (types.includes('netusb') ? { func: new Set(), presetNum: 40 } : null),
		hasCd: types.includes('cd') || zones.some((z) => z.inputs.includes('cd') && !inputs.has('cd')),
	}
}

/** Features used before the receiver has answered: one main zone, nothing else. */
export function defaultFeatures() {
	return {
		systemFunc: new Set(),
		zoneNum: 1,
		inputs: new Map(),
		systemRanges: {},
		zones: [defaultZone('main')],
		tuner: null,
		netusb: null,
		hasCd: false,
	}
}

function defaultZone(id) {
	return {
		id,
		func: new Set(['power', 'volume', 'mute']),
		inputs: [],
		programs: [],
		ranges: {},
		sceneNum: 0,
		cursors: [],
		menus: [],
		actualVolumeModes: [],
		toneModes: [],
	}
}

/** getNameText (without id) → { zones, inputs, programs } as Maps of id → text. */
export function parseNames(json) {
	const toMap = (l) => {
		const m = new Map()
		for (const item of Array.isArray(l) ? l : []) if (item?.id && item.text) m.set(String(item.id), String(item.text))
		return m
	}
	return { zones: toMap(json?.zone_list), inputs: toMap(json?.input_list), programs: toMap(json?.sound_program_list) }
}

export function emptyNames() {
	return { zones: new Map(), inputs: new Map(), programs: new Map() }
}

// ---- names from Yamaha's older XML protocol (YNC). Receivers from about 2012–2017 keep the names
// set on the receiver or in its web page there, while YXC only reports defaults such as "Room" or "HDMI1".

export const LEGACY_ZONE_TAGS = { main: 'Main_Zone', zone2: 'Zone_2', zone3: 'Zone_3', zone4: 'Zone_4' }

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function decodeXml(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e) => {
		if (e[0] === '#')
			return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
		return ENTITIES[e.toLowerCase()] ?? whole
	})
}
const squash = (s) =>
	String(s ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '')

/** Zone name from a <Zone_x><Config>GetParam answer ("" when missing). */
export function parseLegacyZoneName(xml) {
	const m = /<Zone>([^<]*)<\/Zone>/.exec(String(xml ?? ''))
	return m ? decodeXml(m[1]).trim() : ''
}

/** True for names the receiver uses when nobody renamed the zone. */
export function isDefaultZoneName(name) {
	const n = squash(name)
	return n === '' || n === 'main' || n === 'mainzone' || n === 'zonea' || n === 'zoneb' || /^zone[1-4]$/.test(n)
}

/** Renamed inputs from a <System><Config>GetParam answer: Map of YXC input ID → name. */
export function parseLegacyInputNames(xml) {
	const out = new Map()
	const block = /<Name>\s*<Input>([\s\S]*?)<\/Input>\s*<\/Name>/.exec(String(xml ?? ''))
	if (!block) return out
	for (const [, tag, raw] of block[1].matchAll(/<([A-Za-z0-9_]+)>([^<]*)<\/\1>/g)) {
		const id = tag.toLowerCase().replace(/_(\d+)$/, '$1')
		const name = decodeXml(raw).trim()
		// Keep only names the user changed: "HDMI5" for HDMI_5 and "V-AUX" for V_AUX are defaults.
		if (name && squash(name) !== squash(id)) out.set(id, name)
	}
	return out
}

/**
 * Combine YXC names with renamed zones and inputs from the XML protocol.
 * A YXC zone name that several zones share (some receivers answer "Room" for all) is ignored.
 */
export function mergeNames(yxc, legacy, zoneIds) {
	const texts = zoneIds.map((id) => yxc.zones.get(id)).filter(Boolean)
	const shared = new Set(texts.filter((t, i) => texts.indexOf(t) !== i))
	const zones = new Map()
	for (const id of zoneIds) {
		const custom = legacy?.zones?.get(id)
		const text = yxc.zones.get(id)
		if (custom) zones.set(id, custom)
		else if (text && !shared.has(text)) zones.set(id, text)
	}
	const inputs = new Map(yxc.inputs)
	for (const [id, name] of legacy?.inputs ?? []) inputs.set(id, name)
	return { zones, inputs, programs: yxc.programs }
}

/** Which play-info source an input uses: 'netusb', 'tuner', 'cd' or 'none'. */
export function playInfoTypeOf(features, inputId) {
	const known = features?.inputs?.get(inputId)
	if (known) return known.playInfoType
	if (inputId === 'tuner') return 'tuner'
	if (inputId === 'cd') return 'cd'
	if (NETUSB_INPUTS.has(inputId)) return 'netusb'
	return 'none'
}

export function rangeFor(zoneFeatures, id) {
	return zoneFeatures?.ranges?.[id] ?? DEFAULT_RANGES[id] ?? { min: -100, max: 100, step: 1 }
}

/** Clamp to the range and snap to its step. */
export function clampToRange(value, range) {
	const v = Math.min(range.max, Math.max(range.min, Number(value)))
	const steps = Math.round((v - range.min) / range.step)
	const snapped = range.min + steps * range.step
	return Math.round(Math.min(range.max, snapped) * 1000) / 1000
}

/** Volume as raw steps, percent of the range, dB (only when the receiver reports it) and a display text. */
export function volumeInfo(status, range) {
	const raw = Number.isFinite(Number(status?.volume)) ? Number(status.volume) : null
	const percent =
		raw === null || range.max === range.min ? null : Math.round(((raw - range.min) / (range.max - range.min)) * 100)
	const actual = status?.actual_volume
	let db = null
	let display = raw === null ? '' : String(raw)
	if (actual && Number.isFinite(Number(actual.value))) {
		const value = Number(actual.value)
		const unit = String(actual.unit ?? '')
		if (String(actual.mode ?? '').toLowerCase() === 'db' || unit.toLowerCase() === 'db') {
			db = value
			display = `${value.toFixed(1)} dB`
		} else {
			display = unit ? `${value.toFixed(1)} ${unit}` : value.toFixed(1)
		}
	}
	return { raw, percent, db, display }
}

export function formatSeconds(seconds) {
	const s = Number(seconds)
	if (!Number.isFinite(s) || s < 0) return ''
	const h = Math.floor(s / 3600)
	const m = Math.floor((s % 3600) / 60)
	const sec = Math.floor(s % 60)
	const ss = String(sec).padStart(2, '0')
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Tuner frequency as text: FM "101.50 MHz", AM "1395 kHz", DAB "12B 225.648 MHz". */
export function tunerFrequency(info) {
	const band = info?.band
	if (band === 'fm' && Number(info.fm?.freq) > 0) return `${(Number(info.fm.freq) / 1000).toFixed(2)} MHz`
	if (band === 'am' && Number(info.am?.freq) > 0) return `${Number(info.am.freq)} kHz`
	if (band === 'dab' && info.dab) {
		const mhz = Number(info.dab.freq) > 0 ? `${(Number(info.dab.freq) / 1000).toFixed(3)} MHz` : ''
		return [info.dab.ch_label, mhz].filter(Boolean).join(' ')
	}
	return ''
}

/** Station name from RDS (FM) or the DAB service label. */
export function tunerStation(info) {
	if (!info) return ''
	if (info.band === 'dab') return String(info.dab?.service_label ?? '').trim()
	if (info.band === 'fm') {
		const rds = info.rds ?? info.fm?.rds
		return String(rds?.program_service ?? '').trim()
	}
	return ''
}

export function tunerRadioText(info) {
	if (!info) return ''
	if (info.band === 'dab') return String(info.dab?.dls ?? '').trim()
	const rds = info.rds ?? info.fm?.rds
	return String(rds?.radio_text_a || rds?.radio_text_b || '').trim()
}

export function tunerPreset(info) {
	const band = info?.band
	const p = Number(info?.[band]?.preset)
	return Number.isFinite(p) ? p : 0
}

/** Parse a frequency typed by a user. FM accepts MHz ("101.5") or kHz ("101500"). Returns kHz. */
export function parseFrequency(text, band) {
	const n = Number(
		String(text ?? '')
			.replace(',', '.')
			.replace(/[^\d.]/g, ''),
	)
	if (!Number.isFinite(n) || n <= 0) return null
	if (band === 'fm' && n < 1000) return Math.round(n * 1000)
	return Math.round(n)
}
