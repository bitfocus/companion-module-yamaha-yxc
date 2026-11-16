# companion-module-yamaha-yxc

Bitfocus Companion / Buttons module for Yamaha AV receivers and MusicCast devices, using the Yamaha Extended Control (YXC) HTTP API (`http://<host>/YamahaExtendedControl/v1/...`) with UDP event notifications.

See [HELP.md](./companion/HELP.md) and [LICENSE](./LICENSE).

## Build

Requires Node 26 and Yarn 4 (module API 2.1).

```sh
yarn install
yarn package   # builds pkg/yamaha-yxc and yamaha-yxc-<version>.tgz
```

- Buttons: import the folder `pkg/yamaha-yxc`.
- Companion: import the `.tgz` on the Modules page.

## Test

```sh
yarn test
```

The tests run the module against a simulated receiver (`test/fake-receiver.js`, HTTP and UDP events, written from the API spec) and a test double of `@companion-module/base` (`test/mock-base.js`). They need no network and no installed packages.
