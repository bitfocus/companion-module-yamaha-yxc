## Yamaha AV Receiver (MusicCast / YXC)

Controls Yamaha AV receivers and other MusicCast products over the Yamaha Extended Control (YXC) HTTP API: power, volume, mute, inputs, sound programs, Pure Direct and other sound settings, scenes, speakers A/B, HDMI outputs, network playback, tuner and CD.

Any Yamaha device that the MusicCast app can control should work. Older receivers (from before about 2016) that the MusicCast app does not support use a different protocol, and this module does not support them.

### Preparing the receiver

1. Give the receiver a fixed IP address, either in the receiver's network setup or as a DHCP reservation in your router.
2. Turn on **Network Standby** (Setup → Network → Network Standby: On). Without it the receiver does not answer while it is in standby, so it cannot be switched on from a button.

### Connection settings

- **IP address or host name**: the receiver's address. You can also paste a URL.
- **HTTP port**: 80 unless you have a reason to change it.
- **Status poll interval**: how often the module reads the status. Default 2000 ms. With 0 the module relies on events only.
- **Request timeout**: how long to wait for an answer. Default 4000 ms.
- **Receive live events (UDP)**: the receiver reports changes from the remote, the front panel or the MusicCast app straight away. Polling keeps running as a safety net, because UDP packets can get lost.
- **UDP port for events**: 0 picks a free port. Set a fixed port if a firewall sits between the receiver and this computer, and allow incoming UDP on that port. The receiver only sends events to the computer that polls it, and stops 10 minutes after the last request (the module keeps it going).

### Zones

The module reads the zones from the receiver and uses the names you gave them (for example Living Room and Kitchen). Zone A/B models use `main` for Zone A and `zone2` for Zone B.

Receivers from about 2016–2017 (for example RX-V781) keep zone and input names set on the receiver or in its web page in Yamaha's older XML protocol, and report only "Room" and "HDMI1" in the newer API. The module reads both and uses the names you set. If several zones only report the same name, it uses Main, Zone 2 and so on instead. After you rename something, use the action **Re-read the receiver**.

### Actions

- **Power**: on, standby or toggle per zone.
- **Volume: set**: in percent of the range, in receiver steps, or in dB (receivers that report dB).
- **Volume: up/down**: by a number of steps. On most AV receivers one step is 0.5 dB.
- **Mute**: on, off or toggle.
- **Input**: choose an input. It can switch the zone on first, and keep network inputs from starting playback by themselves.
- **Sound program (DSP)**: Straight, 2ch Stereo, Sci-Fi, Surround Decoder and the rest that the receiver offers.
- **Pure Direct, Enhancer, 3D Surround …**: Pure Direct, Direct, Compressed Music Enhancer, 3D Surround, Clear Voice, Bass Extension.
- **Subwoofer, dialogue, balance, bass, treble**: set, increase or decrease.
- **Sleep timer**: a set time, or step through off → 30 → 60 → 90 → 120 → off.
- **Scene**: recall scene 1–n.
- **Speakers A/B, HDMI out, party mode**: on, off or toggle.
- **Front display dimmer**: next level or a set level.
- **Network/USB: playback, repeat or shuffle, recall favourite**.
- **Tuner: preset, band, tune**: recall a preset or step through them, change band, seek, or tune to a frequency (FM in MHz, AM in kHz).
- **CD: playback**: including open/close tray.
- **Menu: cursor and Menu: key**: on-screen menu navigation.
- **Send IR code**: an 8-digit hex code from Yamaha's IR code list, for anything the API does not cover.
- **Custom request**: any YXC request, for example `main/setVolume?volume=up`. The answer goes to the log.
- **Re-read the receiver**: reads features, names and status again, for example after you renamed an input.

### Feedbacks

Zone is on, Zone is muted, Input is selected, Sound program is selected, Pure Direct/Enhancer/… is on, Speaker A/B/HDMI out/party mode is on, Volume compared to a value, Sleep timer is running, Playback state, Tuner band, Tuner preset is playing.

"Input is selected" and "Sound program is selected" only light while the zone is on, unless you untick that option.

### Variables

Zone variables start with the zone ID, for example `$(yxc:main_volume_display)` or `$(yxc:zone2_input_name)`. Replace `yxc` with the label of your connection.

- Per zone: `name`, `power`, `volume` (receiver steps), `volume_percent`, `volume_db`, `volume_display`, `max_volume`, `mute`, `input`, `input_name`, `sleep`, `sound_program`, `sound_program_name`, and the sound settings the zone has (`pure_direct`, `enhancer`, `bass`, `treble`, `subwoofer_volume`, `dialogue_level` …).
- Receiver: `model`, `device_id`, `firmware`, `api_version`, `events` (event listener status and how many events came in), `main_audio_format`, `main_audio_fs`, `speaker_a`, `speaker_b`, `hdmi_out_1`, `hdmi_out_2`, `party_mode`, `dimmer`.
- Network/USB: `netusb_input_name`, `netusb_playback`, `netusb_artist`, `netusb_album`, `netusb_track`, `netusb_time`, `netusb_play_time`, `netusb_total_time`, `netusb_repeat`, `netusb_shuffle`, `netusb_albumart_url`.
- Tuner: `tuner_band`, `tuner_frequency`, `tuner_station`, `tuner_radio_text`, `tuner_preset`.
- CD (models with a CD player): `cd_playback`, `cd_track_number`, `cd_total_tracks`, `cd_track`, `cd_artist`, `cd_time`.

`volume_db` is only filled in when the receiver reports its volume in dB. `volume_display` always shows something.

### Presets

Presets are built from what the receiver reports, so they appear after the first connection: power and sleep, volume and mute, one button per input, one per sound program, sound settings, scenes, network playback and favourites, tuner bands and presets, speakers and HDMI outputs, and menu navigation.

### Troubleshooting

- **No answer from the receiver**: check the IP address and that Network Standby is on. Some receivers stop answering for a few seconds while they switch on.
- **"not with the Yamaha Extended Control API"**: the device answers on HTTP, but it is not a MusicCast device (or it is an older Yamaha receiver).
- **"guarded"**: the receiver refused the command in its current state, typically because the zone is in standby or another input is active.
- **"does not support the command"**: this model does not have that function.
- **Buttons only update on the poll interval**: events are not getting through. Check the `events` variable. If it shows 0 received, a firewall is probably blocking incoming UDP: set a fixed event port and allow it.
- Use **Custom request** to try a command and see the receiver's answer in the log.

This module follows the Yamaha Extended Control API Specification (Basic), rev. 2.00.
