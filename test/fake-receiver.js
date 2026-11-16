// A simulated Yamaha receiver that speaks YXC over HTTP and sends UDP events, built from the API spec.
import http from 'node:http'
import dgram from 'node:dgram'

const INPUTS = [
	['hdmi1', 'none', 'Apple TV'],
	['hdmi2', 'none', 'PlayStation'],
	['hdmi3', 'none', ''],
	['av1', 'none', ''],
	['audio1', 'none', ''],
	['tuner', 'tuner', ''],
	['net_radio', 'netusb', ''],
	['spotify', 'netusb', ''],
	['airplay', 'netusb', ''],
	['bluetooth', 'netusb', ''],
]
const PROGRAMS = ['munich', 'vienna', 'sci-fi', '2ch_stereo', 'surr_decoder', 'straight']

export function createFakeReceiver(opts = {}) {
	const o = {
		apiVersion: 2.11,
		menuTypo: false,
		notYxc: false,
		initializing: 0,
		garbage: false,
		zoneTexts: ['Living Room', 'Kitchen'],
		legacy: null,
		...opts,
	}
	const state = {
		main: {
			power: 'standby',
			sleep: 0,
			volume: 60,
			mute: false,
			max_volume: 161,
			input: 'hdmi1',
			input_text: 'Apple TV',
			sound_program: 'straight',
			surround_3d: false,
			direct: false,
			pure_direct: false,
			enhancer: false,
			tone_control: { mode: 'manual', bass: 0, treble: 0 },
			dialogue_level: 0,
			subwoofer_volume: 0,
			actual_volume: { mode: 'db', value: -50.5, unit: 'dB' },
		},
		zone2: {
			power: 'standby',
			sleep: 0,
			volume: 40,
			mute: false,
			max_volume: 161,
			input: 'net_radio',
			input_text: 'NET RADIO',
		},
		func: { speaker_a: true, speaker_b: false, dimmer: -1, hdmi_out_1: true, hdmi_out_2: false, party_mode: false },
		netusb: {
			input: 'spotify',
			playback: 'stop',
			repeat: 'off',
			shuffle: 'off',
			play_time: 0,
			total_time: 0,
			artist: '',
			album: '',
			track: '',
			albumart_url: '',
		},
		tuner: {
			band: 'fm',
			fm: { preset: 0, freq: 98100, tuned: true },
			am: { preset: 0, freq: 1395, tuned: false },
			rds: { program_service: 'NRK P1', radio_text_a: 'Nyheter', radio_text_b: '' },
			dab: { preset: 0, freq: 225648, ch_label: '12B', service_label: 'NRK MP3', dls: '' },
		},
		signal: { error: 0, format: 'Dolby Atmos', fs: '48 kHz' },
	}
	const log = []
	let eventPort = null
	let initializing = o.initializing
	const udp = dgram.createSocket('udp4')

	const syncDb = (z) => {
		if (z.actual_volume) z.actual_volume.value = Math.round((z.volume * 0.5 - 80.5) * 10) / 10
	}

	function features() {
		return {
			response_code: 0,
			system: {
				func_list: [
					'wired_lan',
					'network_standby',
					'speaker_a',
					'speaker_b',
					'dimmer',
					'hdmi_out_1',
					'hdmi_out_2',
					'party_mode',
				],
				zone_num: 2,
				input_list: INPUTS.map(([id, type]) => ({
					id,
					distribution_enable: true,
					rename_enable: true,
					account_enable: false,
					play_info_type: type,
				})),
				range_step: [{ id: 'dimmer', min: -1, max: 2, step: 1 }],
			},
			zone: [
				{
					id: 'main',
					func_list: [
						'power',
						'sleep',
						'volume',
						'mute',
						'sound_program',
						'surround_3d',
						'direct',
						'pure_direct',
						'enhancer',
						'tone_control',
						'dialogue_level',
						'subwoofer_volume',
						'signal_info',
						'scene',
						'cursor',
						'menu',
						'actual_volume',
					],
					input_list: INPUTS.map(([id]) => id),
					sound_program_list: PROGRAMS,
					range_step: [
						{ id: 'volume', min: 0, max: 161, step: 1 },
						{ id: 'tone_control', min: -12, max: 12, step: 1 },
						{ id: 'dialogue_level', min: 0, max: 3, step: 1 },
						{ id: 'subwoofer_volume', min: -12, max: 12, step: 1 },
						{ id: 'actual_volume_db', min: -80.5, max: 16.5, step: 0.5 },
					],
					scene_num: 4,
					cursor_list: ['up', 'down', 'left', 'right', 'select', 'return'],
					menu_list: ['on_screen', 'top_menu', 'menu', 'option', 'display', 'help', 'home'],
					actual_volume_mode_list: ['db', 'numeric'],
				},
				{
					id: 'zone2',
					func_list: ['power', 'sleep', 'volume', 'mute'],
					input_list: INPUTS.filter(([id]) => !id.startsWith('hdmi')).map(([id]) => id),
					range_step: [{ id: 'volume', min: 0, max: 161, step: 1 }],
				},
			],
			tuner: {
				func_list: ['am', 'fm', 'rds', 'dab'],
				range_step: [{ id: 'fm', min: 87500, max: 108000, step: 50 }],
				preset: { type: 'common', num: 40 },
			},
			netusb: { func_list: ['recent_info', 'play_queue'], preset: { num: 40 } },
		}
	}

	const bool = (v) => v === 'true'
	const ok = (extra = {}) => ({ response_code: 0, ...extra })
	const err = (code) => ({ response_code: code })

	function handle(group, command, q) {
		if (group === 'system') {
			switch (command) {
				case 'getDeviceInfo':
					return ok({
						model_name: 'RX-A2A',
						destination: 'BG',
						device_id: 'AC44F2853A1B',
						system_version: 1.71,
						api_version: o.apiVersion,
						netmodule_version: '1900',
					})
				case 'getFeatures':
					return features()
				case 'getNameText':
					return ok({
						zone_list: [
							{ id: 'main', text: o.zoneTexts[0] },
							{ id: 'zone2', text: o.zoneTexts[1] },
						],
						input_list: INPUTS.filter(([, , t]) => t).map(([id, , text]) => ({ id, text })),
						sound_program_list: PROGRAMS.map((id) => ({ id, text: id === 'sci-fi' ? 'Sci-Fi' : id })),
					})
				case 'getFuncStatus':
					return ok({ ...state.func })
				case 'setSpeakerA':
				case 'setSpeakerB':
				case 'setHdmiOut1':
				case 'setHdmiOut2':
				case 'setPartyMode': {
					const key = {
						setSpeakerA: 'speaker_a',
						setSpeakerB: 'speaker_b',
						setHdmiOut1: 'hdmi_out_1',
						setHdmiOut2: 'hdmi_out_2',
						setPartyMode: 'party_mode',
					}[command]
					state.func[key] = bool(q.get('enable'))
					return ok()
				}
				case 'setDimmer':
					state.func.dimmer = Number(q.get('value'))
					return ok()
				case 'sendIrCode':
					return /^[0-9A-F]{8}$/.test(q.get('code')) ? ok() : err(4)
			}
			return err(3)
		}
		if (group === 'main' || group === 'zone2') {
			const z = state[group]
			const isMain = group === 'main'
			switch (command) {
				case 'getStatus':
					return ok(JSON.parse(JSON.stringify(z)))
				case 'getSignalInfo':
					return isMain ? (z.power === 'on' ? ok({ audio: { ...state.signal } }) : err(5)) : err(3)
				case 'setPower': {
					const p = q.get('power')
					z.power = p === 'toggle' ? (z.power === 'on' ? 'standby' : 'on') : p
					return ok()
				}
				case 'setVolume': {
					const v = q.get('volume')
					const step = Number(q.get('step') || 1)
					if (v === 'up' || v === 'down') {
						if (o.apiVersion < 1.17) return err(4)
						z.volume = Math.max(0, Math.min(161, z.volume + (v === 'up' ? step : -step)))
					} else z.volume = Number(v)
					syncDb(z)
					return ok()
				}
				case 'setActualVolume':
					if (!isMain || q.get('mode') !== 'db' || !q.has('value')) return err(4)
					z.volume = Math.round((Number(q.get('value')) + 80.5) * 2) / 2 / 0.5
					syncDb(z)
					return ok()
				case 'setMute':
					z.mute = bool(q.get('enable'))
					return ok()
				case 'setSleep':
					z.sleep = Number(q.get('sleep'))
					return ok()
				case 'setInput': {
					if (z.power !== 'on') return err(5)
					z.input = q.get('input')
					z.input_text = INPUTS.find(([id]) => id === z.input)?.[2] || z.input.toUpperCase()
					log.push({ inputMode: q.get('mode') })
					return ok()
				}
			}
			if (!isMain) return err(3)
			switch (command) {
				case 'setSoundProgram':
					if (z.power !== 'on') return err(5)
					if (!PROGRAMS.includes(q.get('program'))) return err(4)
					z.sound_program = q.get('program')
					return ok()
				case 'setPureDirect':
				case 'setDirect':
				case 'setEnhancer':
				case 'set3dSurround': {
					const key = {
						setPureDirect: 'pure_direct',
						setDirect: 'direct',
						setEnhancer: 'enhancer',
						set3dSurround: 'surround_3d',
					}[command]
					z[key] = bool(q.get('enable'))
					return ok()
				}
				case 'setToneControl':
					z.tone_control = { mode: q.get('mode'), bass: Number(q.get('bass')), treble: Number(q.get('treble')) }
					return ok()
				case 'setSubwooferVolume':
					z.subwoofer_volume = Number(q.get('volume'))
					return ok()
				case 'setDialogueLevel':
					z.dialogue_level = Number(q.get('value'))
					return ok()
				case 'recallScene':
					return Number(q.get('num')) >= 1 && Number(q.get('num')) <= 4 ? ok() : err(4)
				case 'controlCursor':
					return ok()
				case 'controlMenu':
					return o.menuTypo ? err(3) : ok()
				case 'controlMemu':
					return o.menuTypo ? ok() : err(3)
			}
			return err(3)
		}
		if (group === 'netusb') {
			const n = state.netusb
			switch (command) {
				case 'getPlayInfo':
					return ok({ ...n })
				case 'setPlayback': {
					const p = q.get('playback')
					if (p === 'play_pause') n.playback = n.playback === 'play' ? 'pause' : 'play'
					else if (['play', 'pause', 'stop'].includes(p)) n.playback = p
					if (n.playback === 'play' && !n.track)
						Object.assign(n, {
							artist: 'a-ha',
							album: 'Hunting High and Low',
							track: 'Take On Me',
							total_time: 225,
							play_time: 0,
							albumart_url: '/YamahaRemoteControl/AlbumART/AlbumART3929.jpg',
						})
					return ok()
				}
				case 'toggleRepeat':
					n.repeat = { off: 'one', one: 'all', all: 'off' }[n.repeat]
					return ok()
				case 'toggleShuffle':
					n.shuffle = n.shuffle === 'off' ? 'on' : 'off'
					return ok()
				case 'recallPreset': {
					const z = state[q.get('zone')]
					if (!z) return err(4)
					z.power = 'on'
					z.input = 'net_radio'
					n.input = 'net_radio'
					return ok()
				}
			}
			return err(3)
		}
		if (group === 'tuner') {
			const t = state.tuner
			switch (command) {
				case 'getPlayInfo':
					return ok(JSON.parse(JSON.stringify(t)))
				case 'setBand':
					t.band = q.get('band')
					return ok()
				case 'setFreq':
					if (q.get('tuning') === 'direct') {
						t[q.get('band')].freq = Number(q.get('num'))
						t[q.get('band')].preset = 0
					}
					return ok()
				case 'recallPreset':
					if (q.get('band') !== 'common') return err(4)
					t.band = 'fm'
					t.fm.preset = Number(q.get('num'))
					t.fm.freq = 100000 + Number(q.get('num')) * 100
					return ok()
				case 'switchPreset':
					t.fm.preset = Math.max(1, t.fm.preset + (q.get('dir') === 'next' ? 1 : -1))
					return ok()
				case 'setDabService':
					return ok()
			}
			return err(3)
		}
		return err(3)
	}

	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://x')
		log.push({ path: url.pathname + url.search, appName: req.headers['x-appname'], appPort: req.headers['x-appport'] })
		if (req.headers['x-appport']) eventPort = Number(req.headers['x-appport'])
		const send = (status, body, type = 'application/json') => {
			res.writeHead(status, { 'Content-Type': type })
			res.end(typeof body === 'string' ? body : JSON.stringify(body))
		}
		if (o.garbage) return send(200, '<html>router login</html>', 'text/html')
		if (url.pathname === '/YamahaRemoteControl/ctrl' && req.method === 'POST') {
			// The older XML protocol (YNC), as an RX-V781 answers it. Only the name queries.
			if (!o.legacy) return send(404, 'Not found', 'text/plain')
			const chunks = []
			req.on('data', (c) => chunks.push(c))
			req.on('end', () => {
				const body = Buffer.concat(chunks).toString('utf8')
				log.push({ legacy: body })
				const xml = (inner) => send(200, `<YAMAHA_AV rsp="GET" RC="0">${inner}</YAMAHA_AV>`, 'text/xml')
				if (body.includes('<System><Config>GetParam')) {
					const inputs = Object.entries(o.legacy.inputs ?? {})
						.map(([tag, name]) => `<${tag}>${name}</${tag}>`)
						.join('')
					return xml(
						`<System><Config><Model_Name>RX-V781</Model_Name><Name><Input>${inputs}</Input></Name></Config></System>`,
					)
				}
				const zone = /<(Main_Zone|Zone_\d)><Config>GetParam/.exec(body)?.[1]
				if (zone && zone in (o.legacy.zones ?? {})) {
					return xml(
						`<${zone}><Config><Feature_Availability>Ready</Feature_Availability><Name><Zone>${o.legacy.zones[zone]}</Zone></Name></Config></${zone}>`,
					)
				}
				return send(200, '<YAMAHA_AV rsp="GET" RC="2"></YAMAHA_AV>', 'text/xml')
			})
			return
		}
		const m = /^\/YamahaExtendedControl\/v1\/([^/]+)\/([^/]+)$/.exec(url.pathname)
		if (o.notYxc || !m) return send(404, 'Not found', 'text/plain')
		if (initializing > 0) {
			initializing--
			return send(200, err(1))
		}
		const answer = () => send(200, handle(m[1], m[2], url.searchParams))
		if (fake.delayStatusMs && m[2] === 'getStatus') setTimeout(answer, fake.delayStatusMs)
		else answer()
	})

	const fake = {
		state,
		log,
		opts: o,
		delayStatusMs: 0,
		get eventPort() {
			return eventPort
		},
		listen() {
			return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
		},
		/** Send a UDP event to the port the module asked for. */
		sendEvent(payload) {
			if (!eventPort) throw new Error('module never sent X-AppPort')
			const body = Buffer.from(JSON.stringify({ device_id: 'AC44F2853A1B', ...payload }))
			return new Promise((resolve, reject) =>
				udp.send(body, eventPort, '127.0.0.1', (e) => (e ? reject(e) : resolve())),
			)
		},
		sendRaw(text) {
			return new Promise((resolve) => udp.send(Buffer.from(text), eventPort, '127.0.0.1', () => resolve()))
		},
		close() {
			udp.close()
			server.closeAllConnections?.()
			return new Promise((resolve) => server.close(() => resolve()))
		},
	}
	return fake
}
