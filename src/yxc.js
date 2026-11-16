import http from 'node:http'

/** Response codes from the YXC spec (section 10). */
export const RESPONSE_CODES = {
	0: 'OK',
	1: 'the receiver is initialising',
	2: 'internal error in the receiver',
	3: 'invalid request (this receiver does not support the command)',
	4: 'invalid parameter',
	5: 'guarded (not possible right now, for example with the zone in standby or on another input)',
	6: 'time out',
	99: 'firmware update in progress',
}

export function responseText(code) {
	if (code in RESPONSE_CODES) return RESPONSE_CODES[code]
	if (code >= 100 && code <= 199) return `streaming service error ${code}`
	if (code >= 200 && code <= 299) return `MusicCast link error ${code}`
	return `error ${code}`
}

export class YxcError extends Error {
	/**
	 * @param {'network'|'http'|'protocol'|'device'} kind
	 * @param {string} message
	 * @param {{code?: number, httpStatus?: number, cause?: Error}} [extra]
	 */
	constructor(kind, message, extra = {}) {
		super(message, extra.cause ? { cause: extra.cause } : undefined)
		this.name = 'YxcError'
		this.kind = kind
		this.code = extra.code
		this.httpStatus = extra.httpStatus
	}
}

/** Accepts "192.168.1.20", "192.168.1.20:8080", "http://receiver.local/" and similar. */
export function normaliseHost(input) {
	let host = String(input ?? '').trim()
	let port
	host = host.replace(/^https?:\/\//i, '')
	host = host.replace(/\/.*$/, '')
	const withPort = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host)
	if (withPort) {
		host = withPort[1]
		port = Number(withPort[2])
	}
	host = host.replace(/^\[|\]$/g, '')
	return { host, port }
}

/** Build a query string. Booleans become "true"/"false", undefined/null values are left out. */
export function buildQuery(params = {}) {
	const parts = []
	for (const [key, value] of Object.entries(params)) {
		if (value === undefined || value === null || value === '') continue
		parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
	}
	return parts.length ? `?${parts.join('&')}` : ''
}

export const APP_NAME = 'MusicCast/1.0(Companion)'

export class YxcClient {
	constructor({ host, port = 80, timeout = 4000 }) {
		this.host = host
		this.port = port
		this.timeout = timeout
		this.eventPort = null
		// Yamaha's web server is small: keep the number of parallel connections low.
		this.agent = new http.Agent({ keepAlive: true, keepAliveMsecs: 1000, maxSockets: 2, maxFreeSockets: 2 })
	}

	/** Port that the receiver sends UDP events to. null = do not ask for events. */
	setEventPort(port) {
		this.eventPort = port || null
	}

	destroy() {
		this.agent.destroy()
	}

	/** GET <BaseURL>/v1/<group>/<command>?params and check response_code. */
	async call(group, command, params) {
		const json = await this.get(`/YamahaExtendedControl/v1/${group}/${command}${buildQuery(params)}`)
		const code = Number(json.response_code)
		if (code !== 0) {
			throw new YxcError('device', `${group}/${command}: ${responseText(code)}`, { code })
		}
		return json
	}

	/** GET a path after /v1/, for example "main/setVolume?volume=up". */
	async raw(pathAfterV1) {
		const clean = String(pathAfterV1 ?? '')
			.trim()
			.replace(/^.*\/YamahaExtendedControl\/v1\//i, '')
			.replace(/^\/+/, '')
		if (!clean) throw new YxcError('protocol', 'Empty request path')
		const json = await this.get(`/YamahaExtendedControl/v1/${clean}`)
		const code = Number(json.response_code)
		if (code !== 0) throw new YxcError('device', `${clean}: ${responseText(code)}`, { code })
		return json
	}

	/**
	 * POST to Yamaha's older XML protocol (YNC, /YamahaRemoteControl/ctrl), which receivers from
	 * about 2012–2017 still answer next to YXC. Only used to read names the user set there.
	 */
	legacy(xml) {
		return new Promise((resolve, reject) => {
			const body = Buffer.from(`<?xml version="1.0" encoding="utf-8"?>${xml}`, 'utf8')
			const req = http.request(
				{
					host: this.host,
					port: this.port,
					path: '/YamahaRemoteControl/ctrl',
					method: 'POST',
					agent: this.agent,
					headers: { 'Content-Type': 'text/xml; charset=UTF-8', 'Content-Length': body.length },
				},
				(res) => {
					const chunks = []
					res.on('data', (c) => chunks.push(c))
					res.on('error', (err) => reject(new YxcError('network', err.message, { cause: err })))
					res.on('end', () => {
						const text = Buffer.concat(chunks).toString('utf8')
						if (res.statusCode !== 200) {
							reject(
								new YxcError('http', `HTTP ${res.statusCode} for the XML protocol`, { httpStatus: res.statusCode }),
							)
						} else if (!/<YAMAHA_AV[^>]*RC="0"/.test(text)) {
							reject(new YxcError('protocol', 'No valid answer from the XML protocol'))
						} else resolve(text)
					})
				},
			)
			req.setTimeout(this.timeout, () =>
				req.destroy(new YxcError('network', `no answer within ${this.timeout / 1000} s`)),
			)
			req.on('error', (err) =>
				reject(err instanceof YxcError ? err : new YxcError('network', err.message, { cause: err })),
			)
			req.end(body)
		})
	}

	get(path, retried = false) {
		const headers = { Accept: 'application/json' }
		if (this.eventPort) {
			headers['X-AppName'] = APP_NAME
			headers['X-AppPort'] = String(this.eventPort)
		}
		return new Promise((resolve, reject) => {
			const req = http.request(
				{ host: this.host, port: this.port, path, method: 'GET', agent: this.agent, headers },
				(res) => {
					const chunks = []
					res.on('data', (c) => chunks.push(c))
					res.on('error', (err) => reject(new YxcError('network', err.message, { cause: err })))
					res.on('end', () => {
						const body = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '')
						if (res.statusCode !== 200) {
							reject(
								new YxcError('http', `HTTP ${res.statusCode} for ${path.replace(/\?.*$/, '')}`, {
									httpStatus: res.statusCode,
								}),
							)
							return
						}
						try {
							const json = JSON.parse(body)
							if (!json || typeof json !== 'object' || !('response_code' in json)) {
								reject(new YxcError('protocol', 'The answer is not a Yamaha Extended Control response'))
								return
							}
							resolve(json)
						} catch {
							reject(new YxcError('protocol', 'The answer is not JSON'))
						}
					})
				},
			)
			req.setTimeout(this.timeout, () => {
				req.destroy(new YxcError('network', `no answer within ${this.timeout / 1000} s`))
			})
			req.on('error', (err) => {
				// A kept-alive socket that the receiver closed in the meantime: try once on a new one.
				if (!retried && req.reusedSocket && (err.code === 'ECONNRESET' || err.code === 'EPIPE')) {
					this.get(path, true).then(resolve, reject)
					return
				}
				if (err instanceof YxcError) reject(err)
				else reject(new YxcError('network', err.message || String(err.code), { cause: err }))
			})
			req.end()
		})
	}
}
