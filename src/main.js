import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions } from './actions.js'
import { FEEDBACK_IDS, UpdateFeedbacks } from './feedbacks.js'
import { variableDefinitions, variableValues } from './variables.js'
import { UpdatePresets } from './presets.js'
import { getConfigFields } from './config.js'
import { YxcClient, normaliseHost } from './yxc.js'
import { YxcEventListener } from './events.js'
import {
	DEFAULT_ZONE_NAMES,
	LEGACY_ZONE_TAGS,
	ZONE_IDS,
	defaultFeatures,
	emptyNames,
	isDefaultZoneName,
	mergeNames,
	parseFeatures,
	parseLegacyInputNames,
	parseLegacyZoneName,
	parseNames,
	playInfoTypeOf,
	prettyId,
	rangeFor,
	volumeInfo,
} from './model.js'

export { UpgradeScripts }

/** Thrown inside a poll when the connection was restarted or destroyed meanwhile. */
class Cancelled extends Error {}

/** Read function status and signal info on every n-th poll (events cover the rest). */
const SLOW_EVERY = 10
/** Keep the event subscription alive when polling is off; the receiver drops it after 10 minutes. */
const EVENT_KEEPALIVE_MS = 4 * 60 * 1000

const DEFAULT_INPUTS = [
	'hdmi1',
	'hdmi2',
	'hdmi3',
	'hdmi4',
	'av1',
	'audio1',
	'tuner',
	'net_radio',
	'server',
	'bluetooth',
	'usb',
	'airplay',
	'spotify',
]
const DEFAULT_PROGRAMS = [
	'straight',
	'surr_decoder',
	'2ch_stereo',
	'7ch_stereo',
	'movie',
	'music',
	'standard',
	'sports',
	'action_game',
	'enhanced',
]

export default class YamahaYxcInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.config = {}
		this.client = null
		this.listener = null
		this.host = ''
		this.generation = 0
		this.pollTimer = null
		this.refreshTimers = new Map()
		this.statusKey = null
		this.statusMessage = ''
		this.resetState()
	}

	resetState() {
		this.device = {}
		this.features = defaultFeatures()
		this.featuresFromDevice = false
		this.names = emptyNames()
		/** zone id → getStatus object (without response_code) */
		this.zones = new Map()
		this.funcStatus = null
		this.netusb = null
		this.tuner = null
		this.cd = null
		this.signal = null
		/** Optional reads the receiver answered with "invalid request": 'func', 'signal', 'netusb', 'tuner', 'cd' */
		this.unsupported = new Set()
		this.legacyUnsupported = false
		this.discovered = false
		this.rediscoverRequested = false
		this.cycling = null
		this.lastPollOk = false
		this.pollCount = 0
		this.writeStamps = new Map()
		this.eventState = 'off'
		this.eventCount = 0
		this.lastValues = {}
		this.variableIds = new Set()
	}

	// ---------------------------------------------------------------- lifecycle

	async init(config) {
		this.config = config ?? {}
		this.updateDefinitions()
		await this.start()
	}

	async configUpdated(config) {
		this.stop()
		this.config = config ?? {}
		this.resetState()
		this.updateDefinitions()
		await this.start()
	}

	async destroy() {
		this.stop()
	}

	getConfigFields() {
		return getConfigFields()
	}

	async start() {
		const gen = ++this.generation
		const parsed = normaliseHost(this.config.host)
		if (!parsed.host) {
			this.setStatus(InstanceStatus.BadConfig, 'Enter the IP address of the receiver')
			return
		}
		this.host = parsed.host
		const port = parsed.port ?? (Number(this.config.port) > 0 ? Number(this.config.port) : 80)
		const timeout = Math.min(20000, Math.max(500, Number(this.config.timeout) || 4000))
		this.client = new YxcClient({ host: parsed.host, port, timeout })
		this.setStatus(InstanceStatus.Connecting)
		if (this.config.events !== false) await this.startEvents(gen)
		if (gen !== this.generation) return
		void this.cycle(gen)
	}

	stop() {
		this.generation++
		this.cycling = null
		this.rediscoverRequested = false
		if (this.pollTimer) clearTimeout(this.pollTimer)
		this.pollTimer = null
		for (const t of this.refreshTimers.values()) clearTimeout(t)
		this.refreshTimers.clear()
		this.stopEvents()
		this.client?.destroy()
		this.client = null
	}

	// ---------------------------------------------------------------- events (UDP)

	async startEvents(gen) {
		const listener = new YxcEventListener()
		const wanted = Number(this.config.eventPort) || 0
		try {
			const port = await listener.start(wanted)
			if (gen !== this.generation || !this.client) {
				listener.close()
				return
			}
			this.listener = listener
			this.client.setEventPort(port)
			this.eventState = `listening on UDP ${port}`
			listener.on('event', (msg) => this.handleEvent(gen, msg))
			listener.on('invalid', (text) => this.log('debug', `Ignored a UDP packet that is not JSON: ${text.slice(0, 80)}`))
			listener.on('error', (err) => {
				this.log('warn', `Event listener stopped (${err.message}). Using polling only.`)
				this.stopEvents()
				this.eventState = `failed: ${err.message}`
				this.refreshState()
			})
			this.log('info', `Listening for receiver events on UDP port ${port}`)
		} catch (err) {
			listener.close()
			this.eventState = `failed: ${err.message}`
			this.log(
				'warn',
				`Could not open UDP port ${wanted || '(any free port)'} for events: ${err.message}. Using polling only.`,
			)
		}
	}

	stopEvents() {
		this.listener?.close()
		this.listener = null
		this.client?.setEventPort(null)
	}

	handleEvent(gen, msg) {
		if (gen !== this.generation || !this.client) return
		if (msg.device_id && this.device.device_id && String(msg.device_id) !== String(this.device.device_id)) return
		this.eventCount++
		for (const zone of ZONE_IDS) {
			const z = msg[zone]
			if (!z || typeof z !== 'object') continue
			const status = { ...(this.zones.get(zone) ?? {}) }
			for (const key of ['power', 'input', 'volume', 'mute']) if (key in z) status[key] = z[key]
			this.zones.set(zone, status)
			// Newer than any poll still in flight for this zone.
			this.writeStamps.set(zone, Date.now())
			// Events carry only a few fields (and lose packets); read the rest, debounced.
			this.scheduleRefresh(zone)
			if (z.signal_info_updated) this.scheduleRefresh('signal')
		}
		if (msg.system?.func_status_updated) this.scheduleRefresh('func')
		if (msg.system?.name_text_updated) this.scheduleRefresh('names')
		const net = msg.netusb
		if (net && typeof net === 'object') {
			if ('play_time' in net && this.netusb) this.netusb = { ...this.netusb, play_time: net.play_time }
			if (net.play_info_updated) this.scheduleRefresh('netusb')
			if (Number(net.play_error) > 0) {
				this.log('warn', `Network playback error ${net.play_error}${net.play_message ? `: ${net.play_message}` : ''}`)
			}
		}
		if (msg.tuner?.play_info_updated || msg.tuner?.preset_info_updated) this.scheduleRefresh('tuner')
		const cd = msg.cd
		if (cd && typeof cd === 'object') {
			if (this.cd) {
				const patch = {}
				if ('play_time' in cd) patch.play_time = cd.play_time
				if ('device_status' in cd) patch.device_status = cd.device_status
				this.cd = { ...this.cd, ...patch }
			}
			if (cd.play_info_updated) this.scheduleRefresh('cd')
		}
		this.refreshState()
	}

	// ---------------------------------------------------------------- polling

	async cycle(gen) {
		// One cycle at a time. A cycle that is running schedules the next one when it ends.
		if (gen !== this.generation || !this.client || this.cycling) return
		const token = Symbol('cycle')
		this.cycling = token
		if (this.pollTimer) clearTimeout(this.pollTimer)
		this.pollTimer = null
		if (this.rediscoverRequested) {
			this.rediscoverRequested = false
			this.discovered = false
		}
		const started = Date.now()
		try {
			if (!this.discovered) await this.discover(gen)
			else await this.pollOnce(gen, started)
			if (gen !== this.generation) return
			this.lastPollOk = true
			this.setStatus(InstanceStatus.Ok)
		} catch (err) {
			if (gen !== this.generation || err instanceof Cancelled) return
			this.lastPollOk = false
			if (err.kind === 'network') this.discovered = false
			this.handleError(err)
		} finally {
			if (this.cycling === token) this.cycling = null
		}
		this.scheduleNext(gen)
	}

	scheduleNext(gen) {
		if (gen !== this.generation) return
		if (this.pollTimer) clearTimeout(this.pollTimer)
		this.pollTimer = null
		const interval = Number(this.config.pollInterval ?? 2000)
		let delay
		if (this.rediscoverRequested) delay = 0
		else if (!this.lastPollOk) delay = 5000
		else if (interval > 0) delay = Math.max(250, interval)
		else if (this.listener) delay = EVENT_KEEPALIVE_MS
		else return
		this.pollTimer = setTimeout(() => void this.cycle(gen), delay)
	}

	check(gen) {
		if (gen !== this.generation || !this.client) throw new Cancelled()
	}

	async discover(gen) {
		const c = this.client
		const info = await c.call('system', 'getDeviceInfo')
		this.check(gen)
		const features = parseFeatures(await c.call('system', 'getFeatures'))
		this.check(gen)
		const names = await this.loadNames(features.zones.map((z) => z.id))
		this.check(gen)
		this.device = {
			model: String(info.model_name ?? ''),
			device_id: String(info.device_id ?? info.system_id ?? ''),
			firmware: String(info.system_version ?? ''),
			api_version: Number(info.api_version) || 0,
			destination: String(info.destination ?? ''),
		}
		this.features = features
		this.featuresFromDevice = true
		this.names = names
		this.unsupported.clear()
		const started = Date.now()
		await Promise.all([
			...features.zones.map((z) => this.readZone(z.id, started)),
			this.readFunc(),
			features.netusb ? this.readNetusb() : null,
			features.tuner ? this.readTuner() : null,
			features.hasCd ? this.readCd() : null,
			this.readSignal(),
		])
		this.check(gen)
		this.discovered = true
		this.pollCount = 0
		const zoneText = features.zones.map((z) => this.zoneName(z.id)).join(', ')
		this.log(
			'info',
			`Connected to Yamaha ${this.device.model || 'receiver'} (zones: ${zoneText}; firmware ${this.device.firmware}; API ${this.device.api_version})`,
		)
		this.updateDefinitions()
	}

	async pollOnce(gen, started) {
		this.pollCount++
		const jobs = this.features.zones.map((z) => this.readZone(z.id, started))
		const sources = this.activeSources()
		if (sources.has('netusb') && this.features.netusb) jobs.push(this.readNetusb())
		if (sources.has('tuner') && this.features.tuner) jobs.push(this.readTuner())
		if (sources.has('cd') && this.features.hasCd) jobs.push(this.readCd())
		if (this.pollCount % SLOW_EVERY === 0) {
			jobs.push(this.readFunc())
			if (this.zoneStatus('main').power === 'on') jobs.push(this.readSignal())
		}
		await Promise.all(jobs)
		this.check(gen)
		this.refreshState()
	}

	/** Play-info sources ('netusb', 'tuner', 'cd') used by zones that are on. */
	activeSources() {
		const out = new Set()
		for (const status of this.zones.values()) {
			if (status.power === 'on' && status.input) out.add(playInfoTypeOf(this.features, status.input))
		}
		return out
	}

	async readZone(zone, started = Date.now()) {
		const json = await this.client.call(zone, 'getStatus')
		// A write or an event for this zone came in after this read started: its answer is older.
		if ((this.writeStamps.get(zone) ?? 0) > started) return
		const { response_code: _rc, ...status } = json
		this.zones.set(zone, status)
	}

	/** An optional read: unsupported → remember and skip from now on, other device errors → ignore. */
	async readOptional(key, fetch, apply) {
		if (this.unsupported.has(key) || !this.client) return
		try {
			apply(await fetch())
		} catch (err) {
			if ((err.kind === 'device' && err.code === 3) || (err.kind === 'http' && err.httpStatus === 404)) {
				this.unsupported.add(key)
				return
			}
			if (err.kind === 'device') return
			throw err
		}
	}

	readFunc() {
		return this.readOptional(
			'func',
			() => this.client.call('system', 'getFuncStatus'),
			({ response_code: _rc, ...rest }) => (this.funcStatus = rest),
		)
	}

	readNetusb() {
		return this.readOptional(
			'netusb',
			() => this.client.call('netusb', 'getPlayInfo'),
			({ response_code: _rc, ...rest }) => (this.netusb = rest),
		)
	}

	readTuner() {
		return this.readOptional(
			'tuner',
			() => this.client.call('tuner', 'getPlayInfo'),
			({ response_code: _rc, ...rest }) => (this.tuner = rest),
		)
	}

	readCd() {
		return this.readOptional(
			'cd',
			() => this.client.call('cd', 'getPlayInfo'),
			({ response_code: _rc, ...rest }) => (this.cd = rest),
		)
	}

	readSignal() {
		return this.readOptional(
			'signal',
			() => this.client.call('main', 'getSignalInfo'),
			(json) => (this.signal = json.audio ?? null),
		)
	}

	/** Names from getNameText, completed with renamed zones and inputs from the older XML protocol. */
	async loadNames(zoneIds) {
		let yxc = emptyNames()
		try {
			yxc = parseNames(await this.client.call('system', 'getNameText'))
		} catch (err) {
			if (err.kind !== 'device') throw err
			this.log('debug', `No names from the receiver: ${err.message}`)
		}
		return mergeNames(yxc, await this.readLegacyNames(zoneIds), zoneIds)
	}

	async readLegacyNames(zoneIds) {
		if (this.legacyUnsupported || !this.client) return null
		const c = this.client
		try {
			const inputs = parseLegacyInputNames(
				await c.legacy('<YAMAHA_AV cmd="GET"><System><Config>GetParam</Config></System></YAMAHA_AV>'),
			)
			const zones = new Map()
			for (const id of zoneIds) {
				const tag = LEGACY_ZONE_TAGS[id]
				if (!tag) continue
				try {
					const name = parseLegacyZoneName(
						await c.legacy(`<YAMAHA_AV cmd="GET"><${tag}><Config>GetParam</Config></${tag}></YAMAHA_AV>`),
					)
					if (!isDefaultZoneName(name)) zones.set(id, name)
				} catch (err) {
					this.log('debug', `No ${tag} name from the XML protocol: ${err.message}`)
				}
			}
			if (zones.size || inputs.size) {
				const list = [...zones].concat([...inputs]).map(([id, n]) => `${id} = ${n}`)
				this.log('info', `Names from the receiver's XML protocol: ${list.join(', ')}`)
			}
			return { zones, inputs }
		} catch (err) {
			// Newer receivers do not have the XML protocol at all.
			if (err.kind === 'http' || err.kind === 'protocol') this.legacyUnsupported = true
			this.log('debug', `No names from the XML protocol: ${err.message}`)
			return null
		}
	}

	async readNames() {
		const names = await this.loadNames(this.features.zones.map((z) => z.id))
		const sig = (n) => JSON.stringify([[...n.zones], [...n.inputs], [...n.programs]])
		if (sig(names) === sig(this.names)) return
		this.names = names
		this.updateDefinitions()
	}

	/** Debounced read of one part of the state, after an event or a write. */
	scheduleRefresh(key, delay = 150) {
		if (!this.client || this.refreshTimers.has(key)) return
		const gen = this.generation
		const timer = setTimeout(async () => {
			this.refreshTimers.delete(key)
			if (gen !== this.generation || !this.client) return
			try {
				if (key === 'netusb') await this.readNetusb()
				else if (key === 'tuner') await this.readTuner()
				else if (key === 'cd') await this.readCd()
				else if (key === 'func') await this.readFunc()
				else if (key === 'signal') await this.readSignal()
				else if (key === 'names') await this.readNames()
				else await this.readZone(key)
				if (gen === this.generation) this.refreshState()
			} catch (err) {
				if (gen === this.generation) this.log('debug', `Refreshing ${key} failed: ${err.message}`)
			}
		}, delay)
		this.refreshTimers.set(key, timer)
	}

	/** Re-read features, names and status now (action "Re-read the receiver"). */
	rediscover() {
		if (!this.client) throw new Error('Enter the IP address of the receiver in the connection settings')
		// A cycle is running: the next one re-reads, straight after it.
		this.rediscoverRequested = true
		if (!this.cycling) void this.cycle(this.generation)
	}

	handleError(err) {
		const host = this.host
		if (err.kind === 'network') {
			this.setStatus(
				InstanceStatus.ConnectionFailure,
				`No answer from ${host}: ${err.message}. Check the IP address, and that Network Standby is on in the receiver.`,
			)
		} else if (err.kind === 'http' && err.httpStatus === 404) {
			this.setStatus(
				InstanceStatus.BadConfig,
				`${host} answers on HTTP but not with the Yamaha Extended Control API. Yamaha receivers from before about 2016 use an older protocol that this module does not support.`,
			)
		} else if (err.kind === 'http') {
			this.setStatus(InstanceStatus.ConnectionFailure, `${host}: ${err.message}`)
		} else if (err.kind === 'device' && err.code === 1) {
			this.setStatus(InstanceStatus.Connecting, 'The receiver is starting up')
		} else if (err.kind === 'device' && err.code === 99) {
			this.setStatus(InstanceStatus.UnknownWarning, 'Firmware update in progress on the receiver')
		} else if (err.kind === 'protocol') {
			this.setStatus(InstanceStatus.UnknownError, `${host}: ${err.message}. Is this a Yamaha receiver?`)
		} else {
			this.setStatus(InstanceStatus.UnknownWarning, err.message)
		}
	}

	setStatus(status, message) {
		const key = `${status}|${message ?? ''}`
		if (key === this.statusKey) return
		this.statusKey = key
		this.statusMessage = message ?? ''
		this.updateStatus(status, message ?? null)
		if (status !== InstanceStatus.Ok && status !== InstanceStatus.Connecting && message) this.log('warn', message)
	}

	// ---------------------------------------------------------------- writes (used by actions)

	/** Send a command. Throws an Error with a message for the user (and .code for device errors). */
	async send(group, command, params, { refresh } = {}) {
		if (!this.client) {
			throw new Error(
				this.host ? 'Not connected to the receiver' : 'Enter the IP address of the receiver in the connection settings',
			)
		}
		let result
		try {
			result = await this.client.call(group, command, params)
		} catch (err) {
			const e = new Error(
				err.kind === 'network' ? `No answer from the receiver (${err.message})` : err.message || String(err),
			)
			e.code = err.code
			e.kind = err.kind
			throw e
		}
		if (ZONE_IDS.includes(group)) {
			this.writeStamps.set(group, Date.now())
			this.scheduleRefresh(group)
		}
		for (const key of [].concat(refresh ?? [])) this.scheduleRefresh(key)
		return result
	}

	/** Raw GET for the "custom request" action. */
	async sendRaw(path) {
		if (!this.client) throw new Error('Enter the IP address of the receiver in the connection settings')
		try {
			return await this.client.raw(path)
		} catch (err) {
			throw new Error(err.kind === 'network' ? `No answer from the receiver (${err.message})` : err.message)
		}
	}

	/** Optimistic update after a successful write. */
	patchZone(zone, patch) {
		this.zones.set(zone, { ...(this.zones.get(zone) ?? {}), ...patch })
		this.writeStamps.set(zone, Date.now())
		this.refreshState()
	}

	patchFunc(patch) {
		this.funcStatus = { ...(this.funcStatus ?? {}), ...patch }
		this.refreshState()
	}

	// ---------------------------------------------------------------- state helpers

	zoneFeatures(zone) {
		return this.features.zones.find((z) => z.id === zone) ?? null
	}

	zoneStatus(zone) {
		return this.zones.get(zone) ?? {}
	}

	zoneName(zone) {
		return this.names.zones.get(zone) ?? DEFAULT_ZONE_NAMES[zone] ?? prettyId(zone)
	}

	inputName(id) {
		if (!id) return ''
		return this.names.inputs.get(id) ?? prettyId(id)
	}

	programName(id) {
		if (!id) return ''
		return this.names.programs.get(id) ?? prettyId(id)
	}

	volumeInfo(zone) {
		return volumeInfo(this.zoneStatus(zone), rangeFor(this.zoneFeatures(zone), 'volume'))
	}

	zoneChoices() {
		const ids = this.featuresFromDevice ? this.features.zones.map((z) => z.id) : [...ZONE_IDS]
		if (!ids.includes('main')) ids.unshift('main')
		return ids.map((id) => ({ id, label: this.featuresFromDevice ? this.zoneName(id) : DEFAULT_ZONE_NAMES[id] }))
	}

	inputChoices() {
		const ids = []
		for (const z of this.features.zones) for (const id of z.inputs) if (!ids.includes(id)) ids.push(id)
		return (ids.length ? ids : DEFAULT_INPUTS).map((id) => ({ id, label: this.inputName(id) }))
	}

	programChoices() {
		const ids = []
		for (const z of this.features.zones) for (const id of z.programs) if (!ids.includes(id)) ids.push(id)
		return (ids.length ? ids : DEFAULT_PROGRAMS).map((id) => ({ id, label: this.programName(id) }))
	}

	// ---------------------------------------------------------------- definitions and variables

	updateDefinitions() {
		UpdateActions(this)
		UpdateFeedbacks(this)
		const defs = variableDefinitions(this)
		this.setVariableDefinitions(defs)
		this.variableIds = new Set(Object.keys(defs))
		UpdatePresets(this)
		this.lastValues = {}
		this.refreshState()
	}

	/** Push changed variable values and recheck feedbacks when anything changed. */
	refreshState() {
		const values = variableValues(this)
		const diff = {}
		for (const [k, v] of Object.entries(values)) {
			if (!this.variableIds.has(k)) continue
			if (this.lastValues[k] !== v) {
				diff[k] = v
				this.lastValues[k] = v
			}
		}
		if (Object.keys(diff).length === 0) return
		this.setVariableValues(diff)
		this.checkFeedbacks(...FEEDBACK_IDS)
	}
}
