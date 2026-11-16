export function getConfigFields() {
	return [
		{
			type: 'static-text',
			id: 'setup_info',
			width: 12,
			label: 'Before you start',
			value:
				'Give the receiver a fixed IP address, and turn on Network Standby on the receiver ' +
				'(Setup → Network → Network Standby: On). Without it the receiver cannot be switched on over the network.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'IP address or host name',
			width: 8,
			default: '',
			regex: '/^\\S*$/',
		},
		{
			type: 'number',
			id: 'port',
			label: 'HTTP port',
			width: 4,
			default: 80,
			min: 1,
			max: 65535,
		},
		{
			type: 'number',
			id: 'pollInterval',
			label: 'Status poll interval in ms (0 = rely on events only)',
			width: 6,
			default: 2000,
			min: 0,
			max: 60000,
		},
		{
			type: 'number',
			id: 'timeout',
			label: 'Request timeout in ms',
			width: 6,
			default: 4000,
			min: 500,
			max: 20000,
		},
		{
			type: 'checkbox',
			id: 'events',
			label: 'Receive live events from the receiver (UDP)',
			width: 6,
			default: true,
		},
		{
			type: 'number',
			id: 'eventPort',
			label: 'UDP port for events (0 = pick a free port)',
			width: 6,
			default: 0,
			min: 0,
			max: 65535,
			isVisibleExpression: '$(options:events) == true',
		},
		{
			type: 'static-text',
			id: 'events_info',
			width: 12,
			label: '',
			value:
				'With events on, the receiver tells the module about changes from the remote or the app straight away. ' +
				'Polling still runs as a safety net, because UDP packets can get lost. ' +
				'Set a fixed UDP port if a firewall sits between the receiver and this computer.',
			isVisibleExpression: '$(options:events) == true',
		},
	]
}
