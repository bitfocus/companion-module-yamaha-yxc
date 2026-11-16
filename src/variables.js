import {
	LEVELS,
	SYSTEM_SWITCHES,
	ZONE_SWITCHES,
	formatSeconds,
	tunerFrequency,
	tunerPreset,
	tunerRadioText,
	tunerStation,
} from './model.js'

const ZONE_BASE = {
	name: 'zone name',
	power: 'power (on/standby)',
	volume: 'volume in receiver steps',
	volume_percent: 'volume in percent of the range',
	volume_db: 'volume in dB (when the receiver reports it)',
	volume_display: 'volume as shown on the receiver',
	max_volume: 'max volume (receiver steps)',
	mute: 'mute',
	input: 'input ID',
	input_name: 'input name',
	sleep: 'sleep timer in minutes',
}

const SYSTEM_EXTRA = { dimmer: 'Front display dimmer (-1 = auto)' }

const NETUSB_VARS = {
	netusb_input: 'Network/USB: input ID',
	netusb_input_name: 'Network/USB: input name',
	netusb_playback: 'Network/USB: playback (play/pause/stop)',
	netusb_artist: 'Network/USB: artist',
	netusb_album: 'Network/USB: album',
	netusb_track: 'Network/USB: track',
	netusb_play_time: 'Network/USB: elapsed time',
	netusb_total_time: 'Network/USB: track length',
	netusb_time: 'Network/USB: elapsed / length',
	netusb_repeat: 'Network/USB: repeat',
	netusb_shuffle: 'Network/USB: shuffle',
	netusb_albumart_url: 'Network/USB: album art URL',
}

const TUNER_VARS = {
	tuner_band: 'Tuner: band',
	tuner_frequency: 'Tuner: frequency',
	tuner_station: 'Tuner: station name (RDS/DAB)',
	tuner_radio_text: 'Tuner: radio text',
	tuner_preset: 'Tuner: current preset (0 = none)',
}

const CD_VARS = {
	cd_playback: 'CD: playback',
	cd_track_number: 'CD: track number',
	cd_total_tracks: 'CD: number of tracks',
	cd_track: 'CD: track title',
	cd_artist: 'CD: artist',
	cd_time: 'CD: elapsed time',
}

function zoneExtras(zf) {
	const out = []
	if (zf.func.has('sound_program') || zf.programs.length)
		out.push(['sound_program', 'sound program ID'], ['sound_program_name', 'sound program'])
	for (const [key, s] of Object.entries(ZONE_SWITCHES)) if (zf.func.has(key)) out.push([key, s.label])
	if (zf.func.has('tone_control')) out.push(['bass', 'bass'], ['treble', 'treble'])
	for (const [key, l] of Object.entries(LEVELS)) if (!l.tone && zf.func.has(key)) out.push([key, l.label])
	return out
}

function systemKeys(self) {
	const keys = []
	for (const key of [...Object.keys(SYSTEM_SWITCHES), 'dimmer']) {
		if (self.features.systemFunc.has(key) || (self.funcStatus && key in self.funcStatus)) keys.push(key)
	}
	return keys
}

export function variableDefinitions(self) {
	const defs = {
		model: { name: 'Model name' },
		device_id: { name: 'Device ID' },
		firmware: { name: 'Firmware version' },
		api_version: { name: 'YXC API version' },
		events: { name: 'Event listener status' },
	}
	for (const zf of self.features.zones) {
		const zoneName = self.zoneName(zf.id)
		for (const [key, text] of Object.entries(ZONE_BASE)) defs[`${zf.id}_${key}`] = { name: `${zoneName}: ${text}` }
		for (const [key, text] of zoneExtras(zf)) defs[`${zf.id}_${key}`] = { name: `${zoneName}: ${text}` }
	}
	if (self.featuresFromDevice && !self.unsupported.has('signal')) {
		defs.main_audio_format = { name: 'Main: incoming audio format' }
		defs.main_audio_fs = { name: 'Main: incoming sample rate' }
	}
	for (const key of systemKeys(self)) defs[key] = { name: SYSTEM_SWITCHES[key]?.label ?? SYSTEM_EXTRA[key] }
	if (self.features.netusb) for (const [id, name] of Object.entries(NETUSB_VARS)) defs[id] = { name }
	if (self.features.tuner) for (const [id, name] of Object.entries(TUNER_VARS)) defs[id] = { name }
	if (self.features.hasCd) for (const [id, name] of Object.entries(CD_VARS)) defs[id] = { name }
	return defs
}

const bool = (v) => (typeof v === 'boolean' ? v : '')
const num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v))
const str = (v) => (v === undefined || v === null ? '' : String(v))

export function variableValues(self) {
	const v = {
		model: str(self.device.model),
		device_id: str(self.device.device_id),
		firmware: str(self.device.firmware),
		api_version: self.device.api_version ? String(self.device.api_version) : '',
		events: self.listener ? `${self.eventState} (${self.eventCount} received)` : self.eventState,
	}
	for (const zf of self.features.zones) {
		const z = zf.id
		const st = self.zoneStatus(z)
		const vol = self.volumeInfo(z)
		v[`${z}_name`] = self.zoneName(z)
		v[`${z}_power`] = str(st.power)
		v[`${z}_volume`] = vol.raw ?? ''
		v[`${z}_volume_percent`] = vol.percent ?? ''
		v[`${z}_volume_db`] = vol.db ?? ''
		v[`${z}_volume_display`] = vol.display
		v[`${z}_max_volume`] = num(st.max_volume)
		v[`${z}_mute`] = bool(st.mute)
		v[`${z}_input`] = str(st.input)
		v[`${z}_input_name`] = st.input
			? str(self.names.inputs.get(st.input) || st.input_text || self.inputName(st.input))
			: ''
		v[`${z}_sleep`] = num(st.sleep)
		v[`${z}_sound_program`] = str(st.sound_program)
		v[`${z}_sound_program_name`] = self.programName(st.sound_program)
		for (const key of Object.keys(ZONE_SWITCHES)) v[`${z}_${key}`] = bool(st[key])
		v[`${z}_bass`] = num(st.tone_control?.bass)
		v[`${z}_treble`] = num(st.tone_control?.treble)
		for (const [key, l] of Object.entries(LEVELS)) if (!l.tone) v[`${z}_${key}`] = num(st[key])
	}
	v.main_audio_format = str(self.signal?.format)
	v.main_audio_fs = str(self.signal?.fs)
	for (const key of Object.keys(SYSTEM_SWITCHES)) v[key] = bool(self.funcStatus?.[key])
	v.dimmer = num(self.funcStatus?.dimmer)

	const n = self.netusb ?? {}
	v.netusb_input = str(n.input)
	v.netusb_input_name = self.inputName(n.input)
	v.netusb_playback = str(n.playback)
	v.netusb_artist = str(n.artist)
	v.netusb_album = str(n.album)
	v.netusb_track = str(n.track)
	v.netusb_play_time = formatSeconds(n.play_time)
	v.netusb_total_time = Number(n.total_time) > 0 ? formatSeconds(n.total_time) : ''
	v.netusb_time = v.netusb_total_time ? `${v.netusb_play_time} / ${v.netusb_total_time}` : v.netusb_play_time
	v.netusb_repeat = str(n.repeat)
	v.netusb_shuffle = str(n.shuffle)
	v.netusb_albumart_url = n.albumart_url ? albumArtUrl(self, String(n.albumart_url)) : ''

	const t = self.tuner
	v.tuner_band = str(t?.band)
	v.tuner_frequency = tunerFrequency(t)
	v.tuner_station = tunerStation(t)
	v.tuner_radio_text = tunerRadioText(t)
	v.tuner_preset = t ? tunerPreset(t) : ''

	const c = self.cd ?? {}
	v.cd_playback = str(c.playback)
	v.cd_track_number = num(c.track_number)
	v.cd_total_tracks = num(c.total_tracks)
	v.cd_track = str(c.track)
	v.cd_artist = str(c.artist)
	v.cd_time = formatSeconds(c.play_time)
	return v
}

function albumArtUrl(self, path) {
	if (/^https?:\/\//i.test(path)) return path
	const port = self.client && self.client.port !== 80 ? `:${self.client.port}` : ''
	return `http://${self.host}${port}${path.startsWith('/') ? '' : '/'}${path}`
}
