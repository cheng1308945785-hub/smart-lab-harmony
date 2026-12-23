#!/usr/bin/env bash
set -euo pipefail

source /etc/profile.d/hi3861.sh
SDK="${SDK:-/home/yyds/hi3861_src/hi3861_hdu_iot_application/src}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP_ROOT="$SDK/applications/sample/wifi-iot/app"
STAGE="$APP_ROOT/smartlab_firmware"
APP_BUILD="$APP_ROOT/BUILD.gn"
DIST="$ROOT/hardware/dist"

mkdir -p "$DIST"
rm -rf "$STAGE"
mkdir -p "$STAGE/include" "$STAGE/drivers" "$STAGE/services" "$STAGE/net" "$STAGE/18_environment"

cp "$ROOT"/hardware/firmware_hi3861/*.c "$STAGE/"
cp "$ROOT"/hardware/firmware_hi3861/include/*.h "$STAGE/include/"
cp "$ROOT"/hardware/services/{sensor_filter,edge_alarm_fsm}.{c,h} "$STAGE/services/"
cp "$ROOT"/hardware/net/cmd_dedup.{c,h} "$STAGE/net/"
cp "$ROOT"/hardware/drivers/pin_map.h "$STAGE/drivers/"

HIHOPE="$SDK/vendor/hihope/hispark_pegasus/demo/18_environment"
cp "$HIHOPE"/{aht20.c,aht20.h,oled_ssd1306.c,oled_ssd1306.h,oled_fonts.h} "$STAGE/18_environment/"

MQTT_SRC="$SDK/third_party/paho.mqtt.embedded-c/MQTTPacket/src"
cp "$MQTT_SRC"/*.{c,h} "$STAGE/"
cp "$ROOT/hardware/firmware_hi3861/BUILD.gn" "$STAGE/BUILD.gn"

# Normalize any CRLF line endings from Windows checkout
find "$STAGE" -type f \( -name "*.c" -o -name "*.h" -o -name "*.gn" \) -exec sed -i 's/\r$//' {} +

APP_BUILD_BACKUP="$(mktemp)"
cp "$APP_BUILD" "$APP_BUILD_BACKUP"
restore_app_build() {
  cp "$APP_BUILD_BACKUP" "$APP_BUILD"
  rm -f "$APP_BUILD_BACKUP"
}
trap restore_app_build EXIT

cat <<'EOF' > "$APP_BUILD"
import("//build/lite/config/component/lite_component.gni")

lite_component("app") {
    features = [
        "smartlab_firmware:smartlab_firmware",
    ]
}
EOF

cd "$SDK"

build_node() {
  local profile="$1" output="$2"
  echo "=== Building SmartLab Hi3861 firmware: $profile -> $output ==="
  if [[ "$profile" == "ENV" ]]; then
    printf '#ifndef SMARTLAB_NODE_PROFILE_H\n#define SMARTLAB_NODE_PROFILE_H\n#define SMARTLAB_NODE_ENV 1\n#endif\n' > "$STAGE/include/node_profile.h"
  else
    printf '#ifndef SMARTLAB_NODE_PROFILE_H\n#define SMARTLAB_NODE_PROFILE_H\n#define SMARTLAB_NODE_COLORFUL 1\n#endif\n' > "$STAGE/include/node_profile.h"
  fi
  hb build -f
  cp "$SDK/out/hispark_pegasus/wifiiot_hispark_pegasus/Hi3861_wifiiot_app_allinone.bin" "$DIST/$output"
  ls -lh "$DIST/$output"
}

build_node ENV lab001_env_oled_allinone.bin
build_node COLORFUL lab002_colorful_allinone.bin
echo "=== ALL DONE: Both .bin firmware images built successfully ==="
