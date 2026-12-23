#ifndef SMARTLAB_CONFIG_H
#define SMARTLAB_CONFIG_H

#include <stddef.h>
#include <stdint.h>
#include "node_profile.h"

#if defined(SMARTLAB_NODE_ENV) == defined(SMARTLAB_NODE_COLORFUL)
#error Define exactly one SmartLab node profile
#endif
#ifdef SMARTLAB_NODE_ENV
#define SL_PROFILE "ENV"
#define SL_DEFAULT_ID "lab001"
#define SL_AP_SSID "SmartLab-001"
#else
#define SL_PROFILE "COLORFUL"
#define SL_DEFAULT_ID "lab002"
#define SL_AP_SSID "SmartLab-002"
#endif

/* KVStore values are limited to 128 bytes including the terminator. */
typedef struct {
    char wifi_ssid[33];
    char wifi_pass[65];
    char mqtt_host[128];
    char mqtt_port[6];
    char device_id[64];
    char device_token[128];
} sl_config_t;

void sl_config_defaults(sl_config_t *config);
int sl_config_valid(const sl_config_t *config);
int sl_config_parse_form(const char *form, size_t length, sl_config_t *config);
int sl_url_decode(const char *input, size_t length, char *output, size_t capacity);
void sl_config_load(sl_config_t *config);
int sl_config_save(const sl_config_t *config);

#endif
