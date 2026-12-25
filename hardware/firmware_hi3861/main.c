#include "smartlab.h"
#include "ohos_init.h"
#include "hi_reset.h"
#include "hi_watchdog.h"
#include "hi_time.h"
#include "hi_cipher.h"
#include <stdio.h>
#include <string.h>

sl_state_t g_sl;
sl_config_t g_config;

uint32_t sl_millis(void)
{
    return (uint32_t)((uint64_t)osKernelGetTickCount() * 1000U / osKernelGetTickFreq());
}

void sl_sleep(uint32_t milliseconds)
{
    uint32_t ticks = (uint32_t)(((uint64_t)milliseconds * osKernelGetTickFreq() + 999U) / 1000U);
    osDelay(ticks ? ticks : 1U);
}

void sl_hardware_task(void *argument)
{
    uint32_t next_sample, held_since = 0;
    int holding = 0;
    (void)argument;
    osMutexAcquire(g_sl.mutex, osWaitForever);
    sl_board_init();
    hi_watchdog_set_timeout(10000U);
    hi_watchdog_enable();
    hi_watchdog_feed();
    osMutexRelease(g_sl.mutex);
    next_sample = sl_millis();
    for (;;) {
        uint32_t now;
        hi_watchdog_feed();
        now = sl_millis();
        if (sl_button_pressed()) {
            if (!holding) { holding = 1; held_since = now; }
            if ((uint32_t)(now - held_since) >= 3000U) g_sl.provision_requested = 1;
        } else holding = 0;
        osMutexAcquire(g_sl.mutex, osWaitForever);
        if ((int32_t)(now - next_sample) >= 0) {
            next_sample = now + SL_SAMPLE_MS;
            sl_board_sample(now);
            hi_watchdog_feed();
        }
        sl_board_tick(now);
        osMutexRelease(g_sl.mutex);
        if (g_sl.reboot_pending) {
            sl_sleep(1000);
            hi_hard_reboot(HI_SYS_REBOOT_CAUSE_CMD);
        }
        sl_sleep(50);
    }
}

void sl_network_task(void *argument)
{
    (void)argument;
    /* Give GPIO initialization and the boot-time three-second hold time. */
    sl_sleep(3500);
    for (;;) {
        if (!g_config.wifi_ssid[0] || g_sl.provision_requested) {
            sl_provision();
            sl_sleep(1000);
            continue;
        }
        if (sl_wifi_connect() != 0) {
            g_sl.provision_requested = 1;
            continue;
        }
        sl_mqtt_run();
        sl_sleep(1000);
    }
}

static void smartlab_start(void)
{
    osThreadAttr_t attr;
    uint32_t random[3] = {0};
    unsigned i;
    memset(&g_sl, 0, sizeof(g_sl));
    sl_config_load(&g_config);
    /* Hardware TRNG prevents sample identity reuse after power cycles. */
    for (i = 0; i < 3; ++i) {
        if (hi_cipher_trng_get_random(&random[i]) != 0) {
            uint32_t tick = sl_millis();
            random[0] = tick;
            random[1] = (uint32_t)(uintptr_t)&g_sl ^ (tick * 2654435761U);
            random[2] = tick ^ 0xA5A55A5AU;
            printf("SmartLab TRNG unavailable, using tick-derived boot identity\n");
            break;
        }
    }
    snprintf(g_sl.boot_id, sizeof(g_sl.boot_id), "b-%08lx%08lx%08lx",
             (unsigned long)random[0], (unsigned long)random[1], (unsigned long)random[2]);
    printf("LAB_BOOT v%s board=Hi3861V100 device=%s profile=%s\n", SL_VERSION, g_config.device_id, SL_PROFILE);
    g_sl.mutex = osMutexNew(NULL);
    if (!g_sl.mutex) { printf("SmartLab mutex allocation failed\n"); return; }
    memset(&attr, 0, sizeof(attr));
    attr.name = "SmartLabHardware";
    attr.stack_size = 6144;
    attr.priority = osPriorityAboveNormal;
    if (!osThreadNew(sl_hardware_task, NULL, &attr)) {
        printf("SmartLab hardware task creation failed\n");
        return;
    }
    attr.name = "SmartLabNetwork";
    attr.stack_size = 16384;
    attr.priority = osPriorityNormal;
    if (!osThreadNew(sl_network_task, NULL, &attr)) printf("SmartLab network task creation failed\n");
}

SYS_RUN(smartlab_start);
