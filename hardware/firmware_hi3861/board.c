#include "smartlab.h"
#include "buzzer_melody.h"
#include "hi_adc.h"
#include "hi_errno.h"
#include "hi_gpio.h"
#include "hi_i2c.h"
#include "hi_io.h"
#include "hi_pwm.h"
#ifdef SMARTLAB_NODE_ENV
#include "aht20.h"
#include "oled_ssd1306.h"
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* All board functions except the USER input run under g_sl.mutex. */
#define PWM_PERIOD 40000U
static int pwm_ready[4];
static int board_ready;
static uint32_t next_display;
#ifdef SMARTLAB_NODE_ENV
static unsigned tone_hz, tone_duty;
static int previous_alarm;
static int boot_chime_played;
static char saved_manual_melody[24];
static int pwm0_write_tone(unsigned freq_hz, unsigned duty_pct)
{
    uint32_t div, duty;
    if (!freq_hz || !duty_pct) {
        if (!tone_hz && !tone_duty) return 0;
        if (hi_pwm_stop(HI_PWM_PORT_PWM0) != HI_ERR_SUCCESS) return -1;
        tone_hz = tone_duty = 0;
        return 0;
    }
    if (freq_hz < 620U) freq_hz = 620U;
    if (freq_hz > 8000U) freq_hz = 8000U;
    if (duty_pct > 99U) duty_pct = 99U;
    div = 40000000U / freq_hz;
    if (div < 2U) div = 2U;
    if (div > 65535U) div = 65535U;
    duty = (div * duty_pct) / 100U;
    if (duty < 1U) duty = 1U;
    if (duty >= div) duty = div - 1U;
    if (tone_hz == freq_hz && tone_duty == duty_pct) return 0;
    if (hi_pwm_start(HI_PWM_PORT_PWM0, (unsigned short)duty, (unsigned short)div) != HI_ERR_SUCCESS) return -1;
    tone_hz = freq_hz; tone_duty = duty_pct;
    return 0;
}
#endif

static int pwm_write(unsigned channel, unsigned percent)
{
    if (!pwm_ready[channel]) return -1;
    if (!percent) return hi_pwm_stop((hi_pwm_port)channel) == HI_ERR_SUCCESS ? 0 : -1;
    return hi_pwm_start((hi_pwm_port)channel,
                        (unsigned short)(PWM_PERIOD * percent / 100U),
                        PWM_PERIOD) == HI_ERR_SUCCESS ? 0 : -1;
}

#ifdef SMARTLAB_NODE_ENV
static int buzzer_write(int on, unsigned duty)
{
    if (pwm0_write_tone(on ? 2700U : 0U, on ? duty : 0U)) return -1;
    g_sl.buzzer_on = on;
    g_sl.buzzer_duty = on ? duty : 0;
    return 0;
}
#else
static int rgb_write(int on, const unsigned rgb[3])
{
    unsigned i;
    for (i = 0; i < 3; ++i) {
        /* Nonzero channels remain visible even at the lowest 8-bit value. */
        unsigned duty = on ? (rgb[i] * 100U + 254U) / 255U : 0;
        if (pwm_write(i + 1U, duty)) return -1;
    }
    g_sl.rgb_on = on;
    memcpy(g_sl.rgb, rgb, sizeof(g_sl.rgb));
    return 0;
}
#endif

void sl_board_init(void)
{
    unsigned i;
    int ok = hi_gpio_init() == HI_ERR_SUCCESS;
    g_sl.control_mode_manual = 0;
    g_sl.manual_override_until = 0;
    g_sl.light_dark_threshold = 1000.0f;
    /* Daughterboard pins remain inputs until the compile-time profile is known. */
    for (i = 9; i <= 12; ++i) {
        hi_io_set_func((hi_io_name)i, 0);
        hi_gpio_set_dir((hi_gpio_idx)i, HI_GPIO_DIR_IN);
    }
    hi_io_set_func(HI_IO_NAME_GPIO_5, HI_IO_FUNC_GPIO_5_GPIO);
    hi_io_set_pull(HI_IO_NAME_GPIO_5, HI_IO_PULL_UP);
    hi_gpio_set_dir(HI_GPIO_IDX_5, HI_GPIO_DIR_IN);
#ifdef SMARTLAB_NODE_ENV
    hi_pwm_set_clock(PWM_CLK_XTAL);
    sl_melody_init();
    hi_io_set_func(HI_IO_NAME_GPIO_9, HI_IO_FUNC_GPIO_9_PWM0_OUT);
    pwm_ready[0] = hi_pwm_init(HI_PWM_PORT_PWM0) == HI_ERR_SUCCESS;
    pwm_write(0, 0);
    hi_io_set_func(HI_IO_NAME_GPIO_11, HI_IO_FUNC_GPIO_11_GPIO);
    hi_io_set_pull(HI_IO_NAME_GPIO_11, HI_IO_PULL_NONE);
    hi_io_set_func(HI_IO_NAME_GPIO_13, HI_IO_FUNC_GPIO_13_I2C0_SDA);
    hi_io_set_func(HI_IO_NAME_GPIO_14, HI_IO_FUNC_GPIO_14_I2C0_SCL);
    ok &= hi_i2c_init(HI_I2C_IDX_0, 400000) == HI_ERR_SUCCESS;
    OledInit();
    OledFillScreen(0);
    /* The official AHT20 driver supplies calibration and measurement protocol. */
    sl_sleep(80);
    if (AHT20_Calibrate() != 0) printf("AHT20 calibration failed\n");
    edge_alarm_init(&g_sl.smoke, 300.0f, 20.0f, 100.0f, 3, 3);
    g_sl.smoke_enabled = 1;
#else
    hi_pwm_set_clock(PWM_CLK_160M);
    hi_io_set_func(HI_IO_NAME_GPIO_9, HI_IO_FUNC_GPIO_9_GPIO);
    hi_io_set_pull(HI_IO_NAME_GPIO_9, HI_IO_PULL_NONE);
    hi_io_set_func(HI_IO_NAME_GPIO_7, HI_IO_FUNC_GPIO_7_GPIO);
    hi_io_set_pull(HI_IO_NAME_GPIO_7, HI_IO_PULL_NONE);
    hi_gpio_set_dir(HI_GPIO_IDX_7, HI_GPIO_DIR_IN);
    hi_io_set_func(HI_IO_NAME_GPIO_10, HI_IO_FUNC_GPIO_10_PWM1_OUT);
    hi_io_set_func(HI_IO_NAME_GPIO_11, HI_IO_FUNC_GPIO_11_PWM2_OUT);
    hi_io_set_func(HI_IO_NAME_GPIO_12, HI_IO_FUNC_GPIO_12_PWM3_OUT);
    for (i = 1; i <= 3; ++i) {
        pwm_ready[i] = hi_pwm_init((hi_pwm_port)i) == HI_ERR_SUCCESS;
        pwm_write(i, 0);
    }
#endif
    for (i = 0; i < 3; ++i) {
        sensor_filter_init(&g_sl.filters[i], sl_millis(), 60000U);
        g_sl.readings[i].quality = SENSOR_QUALITY_INVALID;
    }
    strcpy(g_sl.oled_text, "LAB SAFE");
    board_ready = ok;
    if (!ok) printf("Board initialization failed, sensor quality is invalid\n");
}

void sl_board_set_mode(int manual)
{
    /* A repeated AUTO state must not cancel a running RGB override. */
    if (!manual && g_sl.control_mode_manual) g_sl.manual_override_until = 0;
    g_sl.control_mode_manual = manual ? 1 : 0;
    next_display = 0;
}

int sl_button_pressed(void)
{
    hi_gpio_value value = HI_GPIO_VALUE1;
    return hi_gpio_get_input_val(HI_GPIO_IDX_5, &value) == HI_ERR_SUCCESS && value == HI_GPIO_VALUE0;
}

static void filter_value(unsigned index, float raw, float lo, float hi, int valid, uint32_t now, int mq2)
{
    sl_reading_t *r = &g_sl.readings[index];
    r->raw = raw;
    r->quality = valid ? sensor_filter_push(&g_sl.filters[index], raw, lo, hi,
                                            now, mq2, &r->value) : SENSOR_QUALITY_INVALID;
}

void sl_board_sample(uint32_t now)
{
    unsigned short adc = 0;
#ifdef SMARTLAB_NODE_ENV
    float temp = 0, humi = 0;
    int aht_ok = 0;
    int adc_ok;
    if (board_ready && AHT20_StartMeasure() == 0) {
        sl_sleep(85);
        aht_ok = AHT20_GetMeasureResult(&temp, &humi) == 0;
    }
    filter_value(0, temp, -40, 85, aht_ok, now, 0);
    filter_value(1, humi, 0, 100, aht_ok, now, 0);
    adc_ok = hi_adc_read(HI_ADC_CHANNEL_5, &adc, HI_ADC_EQU_MODEL_4,
                          HI_ADC_CUR_BAIS_DEFAULT, 0) == HI_ERR_SUCCESS;
    filter_value(2, adc, 0, 4095, adc_ok, now, 1);
    if (g_sl.smoke_enabled) {
        edge_alarm_state_t s = edge_alarm_update(&g_sl.smoke, g_sl.readings[2].value,
                                                  g_sl.readings[2].quality == SENSOR_QUALITY_OK, now);
        g_sl.alarm = s == EDGE_ALARM || s == EDGE_RECOVERY;
    } else g_sl.alarm = 0;
    if (!previous_alarm && g_sl.alarm) {
        snprintf(saved_manual_melody, sizeof(saved_manual_melody), "%s", g_sl.buzzer_melody);
        (void)sl_melody_start("siren_dual", 1, now);
        snprintf(g_sl.buzzer_melody, sizeof(g_sl.buzzer_melody), "siren_dual");
        g_sl.buzzer_on = 1; g_sl.buzzer_duty = 50;
    } else if (previous_alarm && !g_sl.alarm) {
        sl_melody_stop();
        if (g_sl.manual_buzzer && saved_manual_melody[0]) {
            (void)sl_melody_start(saved_manual_melody, !strcmp(saved_manual_melody, "siren_dual"), now);
            snprintf(g_sl.buzzer_melody, sizeof(g_sl.buzzer_melody), "%s", saved_manual_melody);
        } else if (g_sl.manual_buzzer) {
            g_sl.buzzer_melody[0] = '\0'; (void)pwm0_write_tone(2700U, g_sl.manual_duty);
        } else {
            (void)sl_melody_start("resolved", 0, now);
            snprintf(g_sl.buzzer_melody, sizeof(g_sl.buzzer_melody), "resolved");
        }
    }
    previous_alarm = g_sl.alarm;
    if (!g_sl.alarm && !sl_melody_active()) (void)buzzer_write(g_sl.manual_buzzer, g_sl.manual_duty);
#else
    hi_gpio_value pir = HI_GPIO_VALUE0;
    int adc_ok = hi_adc_read(HI_ADC_CHANNEL_4, &adc, HI_ADC_EQU_MODEL_4,
                             HI_ADC_CUR_BAIS_DEFAULT, 0) == HI_ERR_SUCCESS;
    int pir_ok = hi_gpio_get_input_val(HI_GPIO_IDX_7, &pir) == HI_ERR_SUCCESS;
    filter_value(0, adc, 0, 4095, adc_ok, now, 0);
    /* PIR is a digital state and must not be averaged into fractional motion. */
    g_sl.readings[1].value = g_sl.readings[1].raw = pir == HI_GPIO_VALUE1 ? 1 : 0;
    g_sl.readings[1].quality = pir_ok ? SENSOR_QUALITY_OK : SENSOR_QUALITY_INVALID;
    if (!g_sl.provisioning && !g_sl.control_mode_manual &&
        (g_sl.manual_override_until == 0 || (int32_t)(now - g_sl.manual_override_until) >= 0)) {
        static const unsigned warm[3] = {255, 210, 120};
        static const unsigned cyan[3] = {0, 180, 255};
        static const unsigned off[3] = {0, 0, 0};
        int motion = g_sl.readings[1].quality == SENSOR_QUALITY_OK && g_sl.readings[1].value >= 0.5f;
        int dark = g_sl.readings[0].quality == SENSOR_QUALITY_OK &&
                   g_sl.readings[0].value >= g_sl.light_dark_threshold;
        g_sl.manual_override_until = 0;
        rgb_write(motion, motion ? (dark ? warm : cyan) : off);
    }
#endif
}

void sl_board_set_portal(const char *ip)
{
    g_sl.provisioning = 1;
    snprintf(g_sl.ap_ip, sizeof(g_sl.ap_ip), "%s", ip);
    next_display = 0;
}

void sl_board_on_mqtt_connected(void)
{
#ifdef SMARTLAB_NODE_ENV
    if (!boot_chime_played && !g_sl.alarm && !g_sl.manual_buzzer) {
        boot_chime_played = 1;
        (void)sl_melody_start("boot_ok", 0, sl_millis());
        snprintf(g_sl.buzzer_melody, sizeof(g_sl.buzzer_melody), "boot_ok");
        g_sl.buzzer_on = 1; g_sl.buzzer_duty = 50;
    }
#endif
}

void sl_board_tick(uint32_t now)
{
#ifdef SMARTLAB_NODE_ENV
    char line[24];
    unsigned melody_hz;
    int finished;
    if (sl_melody_tick(now, &melody_hz, &finished))
        (void)pwm0_write_tone(melody_hz, melody_hz ? (g_sl.alarm ? 50U : (g_sl.manual_duty ? g_sl.manual_duty : 50U)) : 0U);
    if (finished && !g_sl.alarm) {
        g_sl.manual_buzzer = 0; g_sl.buzzer_on = 0; g_sl.buzzer_duty = 0; g_sl.buzzer_melody[0] = '\0';
        (void)pwm0_write_tone(0, 0);
    }
    if (next_display && (int32_t)(now - next_display) < 0) return;
    next_display = now + 1000;
    OledFillScreen(0);
    OledShowString(0, 0, g_sl.alarm ? "!! SMOKE ALARM !!" : "SmartLab ENV", 1);
    if (g_sl.provisioning) {
        OledShowString(0, 2, SL_AP_SSID, 1);
        OledShowString(0, 3, "Pass: 12345678", 1);
        OledShowString(0, 4, "Open http://", 1);
        OledShowString(0, 5, g_sl.ap_ip, 1);
        return;
    }
    snprintf(line, sizeof(line), "T %.1f C H %.1f%%", g_sl.readings[0].value, g_sl.readings[1].value);
    OledShowString(0, 2, line, 1);
    snprintf(line, sizeof(line), "Smoke %.0f %s", g_sl.readings[2].value,
             g_sl.readings[2].quality == SENSOR_QUALITY_WARMING_UP ? "WARM" : "");
    OledShowString(0, 3, line, 1);
    OledShowString(0, 4, g_sl.mqtt_up ? (g_sl.control_mode_manual ? "MQTT ON  [MAN]" : "MQTT ON  [AUTO]")
                                      : "MQTT offline", 1);
    /* SSD1306's supplied ASCII font holds 16 characters per line. */
    memcpy(line, g_sl.oled_text, 16);
    line[16] = 0;
    OledShowString(0, 6, line, 1);
    if (strlen(g_sl.oled_text) > 16) OledShowString(0, 7, g_sl.oled_text + 16, 1);
#else
    if (g_sl.provisioning) {
        unsigned rgb[3] = {0, 0, 0};
        rgb[2] = ((now / 700U) & 1U) ? 70U : 0U;
        rgb_write(1, rgb);
    }
#endif
}

static int bool_field(const cJSON *o, const char *name, int *out)
{
    cJSON *v = cJSON_GetObjectItemCaseSensitive(o, name);
    if (!cJSON_IsBool(v)) return -1;
    *out = cJSON_IsTrue(v);
    return 0;
}

cJSON *sl_board_actual(const char *key)
{
    cJSON *o = cJSON_CreateObject();
    if (!o) return NULL;
    if (!strcmp(key, "buzzer")) {
        cJSON_AddBoolToObject(o, "on", g_sl.buzzer_on);
        cJSON_AddNumberToObject(o, "duty", g_sl.buzzer_duty);
        if (g_sl.buzzer_melody[0]) cJSON_AddStringToObject(o, "melody", g_sl.buzzer_melody);
    } else if (!strcmp(key, "oled_msg")) {
        cJSON_AddStringToObject(o, "text", g_sl.oled_text);
    } else if (!strcmp(key, "rgb")) {
        char color[8];
        snprintf(color, sizeof(color), "#%02X%02X%02X", g_sl.rgb[0], g_sl.rgb[1], g_sl.rgb[2]);
        cJSON_AddBoolToObject(o, "on", g_sl.rgb_on);
        cJSON_AddStringToObject(o, "color", color);
    }
    return o;
}

int sl_board_command(const char *key, const cJSON *desired, cJSON **actual, const char **code)
{
    int on;
    *actual = NULL;
    *code = "VALIDATION_ERROR";
    if (!cJSON_IsObject(desired)) return -1;
#ifdef SMARTLAB_NODE_ENV
    if (!strcmp(key, "buzzer")) {
        cJSON *d = cJSON_GetObjectItemCaseSensitive(desired, "duty");
        cJSON *m = cJSON_GetObjectItemCaseSensitive(desired, "melody");
        unsigned duty = 50;
        if (bool_field(desired, "on", &on)) return -1;
        if (d) {
            if (!cJSON_IsNumber(d) || d->valuedouble < 1 || d->valuedouble > 99 ||
                d->valuedouble != d->valueint) return -1;
            duty = (unsigned)d->valueint;
        }
        if (m && (!cJSON_IsString(m) || !sl_melody_is_valid(m->valuestring))) return -1;
        if (g_sl.alarm && !on) {
            *code = "LOCAL_ALARM_ACTIVE";
            *actual = sl_board_actual(key);
            return -1;
        }
        if (g_sl.alarm && on && m && strcmp(m->valuestring, "siren_dual")) {
            *code = "LOCAL_ALARM_ACTIVE"; *actual = sl_board_actual(key); return -1;
        }
        if (g_sl.alarm && on) {
            (void)sl_melody_start("siren_dual", 1, sl_millis());
        } else if (on && m) {
            if (sl_melody_start(m->valuestring, !strcmp(m->valuestring, "siren_dual"), sl_millis())) return -1;
            snprintf(g_sl.buzzer_melody, sizeof(g_sl.buzzer_melody), "%s", m->valuestring);
            snprintf(saved_manual_melody, sizeof(saved_manual_melody), "%s", m->valuestring);
            g_sl.manual_buzzer = 1; g_sl.manual_duty = duty; g_sl.buzzer_on = 1; g_sl.buzzer_duty = duty;
        } else if (on) {
            sl_melody_stop(); g_sl.buzzer_melody[0] = '\0'; saved_manual_melody[0] = '\0';
            if (buzzer_write(1, duty)) { *code = "HARDWARE_ERROR"; return -1; }
            g_sl.manual_buzzer = 1; g_sl.manual_duty = duty;
        } else {
            if (buzzer_write(0, 0)) { *code = "HARDWARE_ERROR"; return -1; }
            sl_melody_stop(); saved_manual_melody[0] = '\0'; g_sl.buzzer_melody[0] = '\0';
            g_sl.manual_buzzer = 0;
        }
    } else if (!strcmp(key, "oled_msg")) {
        cJSON *t = cJSON_GetObjectItemCaseSensitive(desired, "text");
        size_t i;
        if (!cJSON_IsString(t) || strlen(t->valuestring) > 32) return -1;
        for (i = 0; t->valuestring[i]; ++i)
            if ((unsigned char)t->valuestring[i] < 32 || (unsigned char)t->valuestring[i] > 126) return -1;
        strcpy(g_sl.oled_text, t->valuestring);
        next_display = 0;
        sl_board_tick(sl_millis());
    } else {
        *code = "UNSUPPORTED_ACTUATOR";
        return -1;
    }
#else
    if (!strcmp(key, "rgb")) {
        cJSON *color = cJSON_GetObjectItemCaseSensitive(desired, "color");
        const char *s = color ? (cJSON_IsString(color) ? color->valuestring : "") : "#22C55E";
        unsigned rgb[3];
        size_t i;
        if (bool_field(desired, "on", &on) || strlen(s) != 7 || s[0] != '#') return -1;
        for (i = 1; i < 7; ++i)
            if (!((s[i] >= '0' && s[i] <= '9') || (s[i] >= 'a' && s[i] <= 'f') ||
                  (s[i] >= 'A' && s[i] <= 'F'))) return -1;
        for (i = 0; i < 3; ++i) {
            char pair[3] = {s[1 + i * 2], s[2 + i * 2], 0};
            rgb[i] = (unsigned)strtoul(pair, NULL, 16);
        }
        if (rgb_write(on, rgb)) {
            *code = "HARDWARE_ERROR";
            return -1;
        }
        if (!g_sl.control_mode_manual) {
            g_sl.manual_override_until = sl_millis() + 60000U;
            /* Zero means inactive, even when the deadline wraps exactly to zero. */
            if (!g_sl.manual_override_until) g_sl.manual_override_until = 1U;
        }
    } else {
        *code = "UNSUPPORTED_ACTUATOR";
        return -1;
    }
#endif
    *code = "OK";
    *actual = sl_board_actual(key);
    return *actual ? 0 : -1;
}

void sl_board_threshold(const cJSON *t)
{
    cJSON *key = cJSON_GetObjectItemCaseSensitive(t, "sensorKey");
    cJSON *high = cJSON_GetObjectItemCaseSensitive(t, "highValue");
#ifdef SMARTLAB_NODE_ENV
    cJSON *version = cJSON_GetObjectItemCaseSensitive(t, "version");
    cJSON *h = cJSON_GetObjectItemCaseSensitive(t, "hysteresis");
    cJSON *debounce = cJSON_GetObjectItemCaseSensitive(t, "debounceSamples");
    cJSON *enabled = cJSON_GetObjectItemCaseSensitive(t, "enabled");
    if (!cJSON_IsString(key) || strcmp(key->valuestring, "smoke") ||
        !cJSON_IsNumber(version) || version->valuedouble < 1 ||
        version->valuedouble > 2147483647.0 || version->valuedouble != version->valueint ||
        (unsigned)version->valueint <= g_sl.threshold_version || !cJSON_IsBool(enabled)) return;
    if (!cJSON_IsNumber(high) || !(high->valuedouble > 0 && high->valuedouble <= 4095) ||
        !cJSON_IsNumber(h) || !(h->valuedouble >= 0 && h->valuedouble < high->valuedouble) ||
        !cJSON_IsNumber(debounce) || debounce->valueint < 1 || debounce->valueint > 100 ||
        debounce->valuedouble != debounce->valueint) return;
    /* Distinct JSON numbers can round to the same float. */
    if ((float)h->valuedouble >= (float)high->valuedouble) return;
    /* Discard samples from the old configuration but keep active alarms latched. */
    g_sl.smoke.over_count = 0;
    g_sl.smoke.recovery_count = 0;
    if (g_sl.smoke.state == EDGE_PENDING_ALARM) g_sl.smoke.state = EDGE_NORMAL;
    else if (g_sl.smoke.state == EDGE_RECOVERY) g_sl.smoke.state = EDGE_ALARM;
    g_sl.smoke.high_threshold = (float)high->valuedouble;
    g_sl.smoke.hysteresis = (float)h->valuedouble;
    g_sl.smoke.debounce_n = (unsigned)debounce->valueint;
    g_sl.smoke_enabled = cJSON_IsTrue(enabled);
    g_sl.threshold_version = (unsigned)version->valueint;
#else
    if (cJSON_IsString(key) && !strcmp(key->valuestring, "light") &&
        cJSON_IsNumber(high) && high->valuedouble >= 0 && high->valuedouble <= 4095)
        g_sl.light_dark_threshold = (float)high->valuedouble;
#endif
}
