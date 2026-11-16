import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'

/**
 * Receives YXC event notifications (UDP unicast with a JSON body, spec section 11).
 * The receiver sends them to the port given in the X-AppPort header of our HTTP requests,
 * for 10 minutes after the last request.
 *
 * Emits 'event' (object, rinfo), 'invalid' (text, rinfo) and 'error' (Error).
 */
export class YxcEventListener extends EventEmitter {
	constructor() {
		super()
		this.socket = null
		this.port = null
	}

	/** Bind to the port (0 = any free port). Resolves with the bound port. */
	start(port = 0) {
		return new Promise((resolve, reject) => {
			const socket = dgram.createSocket('udp4')
			const onStartError = (err) => {
				socket.close()
				reject(err)
			}
			socket.once('error', onStartError)
			socket.on('message', (msg, rinfo) => {
				const text = msg.toString('utf8').replace(/^﻿/, '')
				try {
					const json = JSON.parse(text)
					if (json && typeof json === 'object') this.emit('event', json, rinfo)
					else this.emit('invalid', text, rinfo)
				} catch {
					this.emit('invalid', text, rinfo)
				}
			})
			socket.bind(port, () => {
				socket.off('error', onStartError)
				socket.on('error', (err) => this.emit('error', err))
				this.socket = socket
				this.port = socket.address().port
				resolve(this.port)
			})
		})
	}

	close() {
		if (this.socket) {
			try {
				this.socket.close()
			} catch {
				// already closed
			}
		}
		this.socket = null
		this.port = null
		this.removeAllListeners()
	}
}
