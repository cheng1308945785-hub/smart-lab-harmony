#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../services/sensor_filter.h"
#include "../services/edge_alarm_fsm.h"
#include "../net/cmd_dedup.h"
#include "buzzer_melody.h"

#define CHECK(expr) do { if (!(expr)) { \
    printf("%s:%d: failed: %s\n", __FILE__, __LINE__, #expr); \
    exit(EXIT_FAILURE); \
} } while (0)

static void test_filter(void)
{
    sensor_filter_t f;
    float out;
    uint32_t ms = UINT32_MAX;
    sensor_filter_init(&f, 0, 60000);
    CHECK(sensor_filter_push(&f, 10, 0, 1000, 59999, 1, &out) == SENSOR_QUALITY_WARMING_UP);
    CHECK(sensor_filter_push(&f, 10, 0, 1000, 60000, 1, &out) == SENSOR_QUALITY_OK);
    CHECK(sensor_filter_push(&f, 10, 0, 1000, ms, 1, &out) == SENSOR_QUALITY_OK);
    ++ms; /* P1-01: wrap before promotion to the host's unsigned long. */
    CHECK(sensor_filter_push(&f, 10, 0, 1000, ms, 1, &out) == SENSOR_QUALITY_OK);
    CHECK(sensor_filter_push(&f, 999, 0, 1000, 1, 1, &out) == SENSOR_QUALITY_OK);
    CHECK(out == 10);
    CHECK(sensor_filter_push(&f, 10, 0, 1000, 2, 1, &out) == SENSOR_QUALITY_OK);
    CHECK(out == 10);

    sensor_filter_init(&f, 0, 0);
    /* Medians: 10, 20, 20, 30, 40, 50. The sixth displaces 10. */
    for (int i = 1; i <= 6; ++i) {
        CHECK(sensor_filter_push(&f, i * 10, 0, 100, i, 0, &out) == SENSOR_QUALITY_OK);
        if (i == 5) CHECK(out == 24);
    }
    CHECK(out == 32);
}

static void test_alarm(void)
{
    edge_alarm_fsm_t f;
    edge_alarm_init(&f, 100, 10, 50, 3, 3);
    CHECK(edge_alarm_update(&f, 100, 1, 0) == EDGE_NORMAL);
    CHECK(edge_alarm_update(&f, 101, 1, 1) == EDGE_PENDING_ALARM);
    CHECK(edge_alarm_update(&f, 150, 0, 2) == EDGE_PENDING_ALARM);
    CHECK(edge_alarm_update(&f, 101, 1, 3) == EDGE_PENDING_ALARM);
    CHECK(edge_alarm_update(&f, 101, 1, 4) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 91, 1, 5) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 90, 1, 6) == EDGE_RECOVERY);
    CHECK(edge_alarm_update(&f, 91, 1, 7) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 90, 1, 8) == EDGE_RECOVERY);
    CHECK(edge_alarm_update(&f, 89, 1, 9) == EDGE_RECOVERY);
    CHECK(edge_alarm_update(&f, 90, 1, 10) == EDGE_NORMAL);
    CHECK(edge_alarm_update(&f, 150, 1, 11) == EDGE_ALARM);

    edge_alarm_init(&f, 10, 10, 50, 1, 1); /* P1-02 and P1-03 */
    CHECK(edge_alarm_update(&f, 11, 1, 0) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 0, 0, 1) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 1, 1, 2) == EDGE_ALARM);
    CHECK(edge_alarm_update(&f, 0, 1, 3) == EDGE_NORMAL);
}

static void test_dedup(void)
{
    cmd_dedup_t d;
    char id[CMD_ID_MAX_LENGTH];
    cmd_dedup_init(&d);
    CHECK(!cmd_dedup_seen(&d, "0"));
    CHECK(cmd_dedup_remember(&d, "0"));
    CHECK(cmd_dedup_seen(&d, "0"));
    CHECK(!cmd_dedup_remember(&d, "0"));
    CHECK(!cmd_dedup_remember(&d, ""));
    CHECK(!cmd_dedup_seen(&d, ""));
    for (int i = 1; i < CMD_DEDUP_CAPACITY; ++i) {
        snprintf(id, sizeof id, "%d", i);
        CHECK(cmd_dedup_remember(&d, id));
    }
    CHECK(cmd_dedup_seen(&d, "0"));
    /* A rejected insert must leave the full ring intact. */
    char too_long[CMD_ID_MAX_LENGTH + 1];
    memset(too_long, 'x', CMD_ID_MAX_LENGTH);
    too_long[CMD_ID_MAX_LENGTH] = '\0';
    CHECK(!cmd_dedup_remember(&d, too_long));
    CHECK(!cmd_dedup_seen(&d, too_long));
    CHECK(cmd_dedup_seen(&d, "0"));
    /* mqtt.c only commits on success. A failed lookup must not reserve the ID. */
    CHECK(!cmd_dedup_seen(&d, "retry"));
    CHECK(d.count == CMD_DEDUP_CAPACITY && d.next == 0);
    CHECK(cmd_dedup_remember(&d, "retry"));
    CHECK(cmd_dedup_seen(&d, "retry"));
    CHECK(!cmd_dedup_seen(&d, "0"));
    CHECK(cmd_dedup_seen(&d, "1"));
}

static void start(const char *name)
{
    CHECK(sl_melody_is_valid(name));
    CHECK(sl_melody_start(name, 0, 0) == 0);
    CHECK(sl_melody_active() && !strcmp(sl_melody_name(), name));
}

static void test_melodies(void)
{
    static const char *const names[] = {
        "boot_ok", "resolved", "mario", "imperial", "coffin", "faded", "megalovania",
        "guyongzhe", "qifengle", "qingtian", "daoxiang", "bad_apple", "kanon_rock"
    };
    unsigned hz;
    int done;
    sl_melody_init();
    CHECK(sl_melody_start("unknown", 0, 0) != 0);
    for (size_t i = 0; i < sizeof names / sizeof names[0]; ++i) {
        int sounded = 0;
        start(names[i]);
        for (uint32_t t = 0; t < 15000; ++t) {
            sl_melody_tick(t, &hz, &done);
            CHECK(!hz || (hz >= 620 && hz <= 8000));
            sounded |= hz != 0;
            if (done) break;
        }
        CHECK(sounded && done && !hz && !sl_melody_active());
    }
    start("siren_dual");
    for (uint32_t t = 0; t < 60000; ++t) {
        sl_melody_tick(t, &hz, &done);
        CHECK(!done && sl_melody_active());
        CHECK(hz == ((t / 120) % 2 ? 3200U : 2400U));
    }
    sl_melody_stop();
    CHECK(!sl_melody_active());
}

static void test_countdown(void)
{
    unsigned hz, previous = 0, changes = 0, phase = 0;
    uint32_t last = 0, gap = UINT32_MAX;
    int done;
    start("c4_bomb");
    for (uint32_t t = 0; t < 10000; ++t) {
        if (!sl_melody_tick(t, &hz, &done)) continue;
        if (done) break;
        if (phase < 40) {
            CHECK(hz == (phase % 2 ? 0U : 2800U));
            if (phase && hz) {
                CHECK(phase <= 20 ? t - last < gap : t - last == 85);
                gap = t - last;
            }
            if (hz) last = t;
        } else {
            CHECK(hz >= 620 && hz <= 8000);
            if (hz != previous) ++changes;
        }
        previous = hz;
        ++phase;
    }
    CHECK(phase == 76 && changes > 20);
    CHECK(done && !hz && !sl_melody_active());
}

int main(void)
{
    test_filter();
    test_alarm();
    test_dedup();
    test_melodies();
    test_countdown();
    puts("Firmware core tests passed");
    return 0;
}
