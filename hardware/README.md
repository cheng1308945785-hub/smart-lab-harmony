# Hi3861 southbound hardware

## REST simulator

Start the backend at `http://127.0.0.1:3000`, then run:

```sh
node hardware/sim/virtual_hi3861.mjs
```

The simulator posts ENV telemetry every five seconds and polls pending commands every 1.5 seconds. Configure `BASE_URL`, `DEVICE_ID` (default `lab001`), and `DEVICE_TOKEN` (default `demo-device-token-lab001`) through environment variables. `--spike-smoke` injects a single smoke ADC reading of 420, while `--once` runs one telemetry and command-poll cycle. In an interactive terminal, `spike-smoke`, `sample`, and `quit` are available.

## Hi3861 WSL2 build

The reproducible build runs inside the Hi3861 SDK WSL2 distribution. The script
stages the firmware and official HiHope drivers into the SDK, temporarily adds
the target to the SDK app graph, then restores that graph on exit.

From Ubuntu 20.04, with the SDK already installed at the path expected by
`/etc/profile.d/hi3861.sh`, run:

```bash
cd /mnt/c/Users/<you>/Desktop/Antigravety/Internship
bash hardware/scripts/build_hi3861_wsl.sh
```

The two output images are written to `hardware/dist/` as
`lab001_env_oled_allinone.bin` and `lab002_colorful_allinone.bin`. The script
does not commit staged SDK files or binary images.

## Firmware map

- `drivers/pin_map.h` records the verified Pegasus GPIO assignments and high-impedance boot requirement.
- `services/` contains bounded sensor filtering and local edge alarm state logic.
- `net/` contains the fixed-capacity command deduplication ring.
- `app/app_main.c` is the LiteOS-M four-task entry skeleton with safe-off startup.
- `BUILD.gn` defines the portable C99 static library source list.

The C code keeps SDK-specific calls behind adapter declarations. Bind those adapters to the matching Hi3861 LiteOS-M SDK in the target build environment.
