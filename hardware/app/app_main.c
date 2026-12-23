#include <stdio.h>
#include <stddef.h>
#include "../drivers/pin_map.h"
#include "../net/cmd_dedup.h"
#include "../services/edge_alarm_fsm.h"
#include "../services/sensor_filter.h"

/* SDK adapter boundary: bind these callbacks to LiteOS-M, IoT hardware and
 * HTTP APIs in the OpenHarmony Hi3861 SDK integration project. */
typedef void (*task_entry_t)(void *);
extern int os_task_create(const char *name, task_entry_t entry, void *arg, unsigned int stack_size);
extern void board_set_high_z(unsigned int gpio);
extern void board_safe_outputs_off(void);
extern void board_log_line(const char *line);

static sensor_filter_t g_filter;
static edge_alarm_fsm_t g_alarm;
static cmd_dedup_t g_cmd_dedup;
static char g_json_payload[256];

static void task_sensor(void *arg) { (void)arg; for (;;) { /* sample AHT20/MQ-2, filter, queue every 5 s */ } }
static void task_control(void *arg) { (void)arg; for (;;) { /* edge FSM, actuator arbitration, safety */ } }
static void task_net(void *arg) { (void)arg; for (;;) { /* Wi-Fi, REST telemetry, command poll/results */ } }
static void task_log(void *arg) { (void)arg; for (;;) { /* low-rate UART health and diagnostics */ } }

int hardware_app_start(void) {
    static const unsigned int shared_pins[] = { PIN_BUZZER_PWM0_GPIO, PIN_RGB_RED_PWM1_GPIO,
        PIN_MQ2_ADC5_GPIO, PIN_RGB_BLUE_PWM3_GPIO };
    unsigned int i;
    int written;
    char banner[96];
    for (i = 0; i < sizeof(shared_pins) / sizeof(shared_pins[0]); ++i) board_set_high_z(shared_pins[i]);
    board_safe_outputs_off();
    sensor_filter_init(&g_filter, 0UL, 45000UL);
    edge_alarm_init(&g_alarm, 300.0f, 25.0f, 100.0f, 3U, 5U);
    cmd_dedup_init(&g_cmd_dedup);
    written = snprintf(banner, sizeof(banner), "LAB_BOOT v0.2.0 board=Hi3861V100 profile=ENV");
    if (written > 0) board_log_line(banner);
    (void)snprintf(g_json_payload, sizeof(g_json_payload), "{\"boardProfile\":\"ENV\",\"seq\":%lu}", 0UL);
    if (os_task_create("task_sensor", task_sensor, NULL, 5120U) != 0) return -1;
    if (os_task_create("task_control", task_control, NULL, 5120U) != 0) return -1;
    if (os_task_create("task_net", task_net, NULL, 7168U) != 0) return -1;
    if (os_task_create("task_log", task_log, NULL, 3072U) != 0) return -1;
    return 0;
}
