#include "smartlab_config.h"
#include "kv_store.h"
#include <stdio.h>
#include <string.h>

/* Six KVStore values cannot be committed atomically. A validity marker makes
 * an interrupted save fall back to the portal instead of using mixed secrets. */
void sl_config_load(sl_config_t *c)
{
    char marker[8] = {0};
    sl_config_defaults(c);
    if (UtilsGetValue("sl_valid", marker, sizeof(marker)) < 0 || strcmp(marker, "1")) return;
#define LOAD(name) do { \
    char value[128] = {0}; \
    int n = UtilsGetValue(#name, value, sizeof(value)); \
    if (n >= 0 && strlen(value) < sizeof(c->name)) strcpy(c->name, value); \
    else goto invalid; \
} while (0)
    LOAD(wifi_ssid);
    LOAD(wifi_pass);
    LOAD(mqtt_host);
    LOAD(mqtt_port);
    LOAD(device_id);
    LOAD(device_token);
#undef LOAD
    if (sl_config_valid(c)) return;
invalid:
    printf("SmartLab configuration incomplete, opening provisioning\n");
    sl_config_defaults(c);
}

int sl_config_save(const sl_config_t *c)
{
    if (!sl_config_valid(c) || UtilsSetValue("sl_valid", "0") != 0) return -1;
#define SAVE(name) if (UtilsSetValue(#name, c->name) != 0) return -1
    SAVE(wifi_ssid);
    SAVE(wifi_pass);
    SAVE(mqtt_host);
    SAVE(mqtt_port);
    SAVE(device_id);
    SAVE(device_token);
#undef SAVE
    return UtilsSetValue("sl_valid", "1") == 0 ? 0 : -1;
}
