#ifndef SMARTLAB_H
#define SMARTLAB_H

#include "smartlab_config.h"
#include "cmsis_os2.h"
#include "cJSON.h"
#include "sensor_filter.h"
#include "edge_alarm_fsm.h"

#define SL_VERSION "1.0.0"
#define SL_SAMPLE_MS 1000U
#define SL_TELEMETRY_MS 5000U
#define SL_MQTT_BUFFER 4096

typedef struct {
    float value;
    float raw;
    sensor_quality_t quality;
} sl_reading_t;

typedef struct {
    osMutexId_t mutex;
    sl_reading_t readings[3];
    sensor_filter_t filters[3];
    edge_alarm_fsm_t smoke;
    int smoke_enabled;
    unsigned threshold_version;
    int alarm;
    int buzzer_on;
    unsigned buzzer_duty;
    char buzzer_melody[24];
    int manual_buzzer;
    unsigned manual_duty;
    int rgb_on;
    unsigned rgb[3];
    int control_mode_manual;
    uint32_t manual_override_until;
    float light_dark_threshold;
    char oled_text[33];
    char ap_ip[16];
    int provisioning;
    int wifi_up;
    int mqtt_up;
    volatile int provision_requested;
    volatile int reboot_pending;
    char boot_id[40];
    uint32_t seq;
} sl_state_t;

extern sl_state_t g_sl;
extern sl_config_t g_config;
uint32_t sl_millis(void);
void sl_sleep(uint32_t milliseconds);
void sl_board_init(void);
void sl_board_set_mode(int manual);
void sl_board_tick(uint32_t now);
int sl_button_pressed(void);
void sl_board_sample(uint32_t now);
int sl_board_command(const char *key, const cJSON *desired, cJSON **actual, const char **code);
cJSON *sl_board_actual(const char *key);
void sl_board_threshold(const cJSON *threshold);
void sl_board_set_portal(const char *ip);
void sl_board_on_mqtt_connected(void);
void sl_hardware_task(void *argument);
void sl_network_task(void *argument);
int sl_wifi_connect(void);
int sl_wifi_alive(void);
void sl_provision(void);
void sl_mqtt_run(void);
int sl_send_all(int socket_fd, const void *data, size_t size);

#endif
