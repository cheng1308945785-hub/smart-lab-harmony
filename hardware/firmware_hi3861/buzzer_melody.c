#include "buzzer_melody.h"
#include <string.h>

typedef struct {
    uint16_t hz;
    uint16_t ms;
} note_t;

typedef struct {
    const char *name;
    const note_t *notes;
    uint16_t count;
} tune_t;

/* 12-TET note frequencies (D#5..A7, all >= 622 Hz for Hi3861 40 MHz 16-bit PWM). */
enum {
    R   = 0,
    DS5 = 622,  E5  = 659,  F5  = 698,  FS5 = 740,  G5  = 784,  GS5 = 831,
    A5  = 880,  AS5 = 932,  B5  = 988,
    C6  = 1047, CS6 = 1109, D6  = 1175, DS6 = 1245, E6  = 1319, F6  = 1397,
    FS6 = 1480, G6  = 1568, GS6 = 1661, A6  = 1760, AS6 = 1865, B6  = 1976,
    C7  = 2093, CS7 = 2217, D7  = 2349, DS7 = 2489, E7  = 2637, F7  = 2794,
    FS7 = 2960, G7  = 3136, GS7 = 3322, A7  = 3520
};

#define N(h, d) { (uint16_t)(h), (uint16_t)(d) }
#define ARR_LEN(a) ((uint16_t)(sizeof(a) / sizeof((a)[0])))

/* 1. Industrial: startup / MQTT-online ascending triad */
static const note_t t_boot_ok[] = {
    N(C6, 110), N(E6, 110), N(G6, 120), N(C7, 260)
};

/* 2. Industrial: alarm resolved confirmation chime */
static const note_t t_resolved[] = {
    N(G6, 130), N(C7, 260)
};

/* 3. Classic: Super Mario Bros overworld intro */
static const note_t t_mario[] = {
    N(E6, 120), N(E6, 120), N(R, 120), N(E6, 120), N(R, 120), N(C6, 120), N(E6, 220),
    N(G6, 240), N(R, 220), N(G5, 240), N(R, 220),
    N(C6, 180), N(R, 100), N(G5, 180), N(R, 100), N(E5, 220), N(R, 80),
    N(A5, 160), N(B5, 160), N(AS5, 110), N(A5, 200),
    N(G5, 130), N(E6, 130), N(G6, 130), N(A6, 220), N(F6, 120), N(G6, 160),
    N(R, 80), N(E6, 160), N(C6, 120), N(D6, 120), N(B5, 240)
};

/* 4. Classic: Star Wars Imperial March */
static const note_t t_imperial[] = {
    N(A5, 360), N(A5, 360), N(A5, 360), N(F5, 260), N(C6, 120),
    N(A5, 360), N(F5, 260), N(C6, 120), N(A5, 580), N(R, 120),
    N(E6, 360), N(E6, 360), N(E6, 360), N(F6, 260), N(C6, 120),
    N(GS5, 360), N(F5, 260), N(C6, 120), N(A5, 580)
};

/* 5. EDM: Astronomia (Coffin Dance Drop) */
static const note_t t_coffin[] = {
    N(G5, 200), N(G5, 200), N(D6, 200), N(C6, 200), N(B5, 200), N(A5, 200),
    N(A5, 200), N(A5, 200), N(C6, 200), N(B5, 200), N(A5, 200), N(G5, 200),
    N(G5, 200), N(B6, 140), N(A6, 140), N(B6, 140), N(A6, 140), N(B6, 200),
    N(G5, 200), N(G5, 200), N(B6, 140), N(A6, 140), N(B6, 140), N(A6, 140), N(B6, 260)
};

/* 6. EDM: Alan Walker - Faded chorus */
static const note_t t_faded[] = {
    N(FS6, 280), N(FS6, 280), N(FS6, 280), N(AS6, 280),
    N(DS7, 280), N(DS7, 280), N(DS7, 280), N(CS7, 280),
    N(AS6, 280), N(AS6, 280), N(AS6, 280), N(AS6, 280),
    N(F6, 280),  N(F6, 280),  N(F6, 280),  N(DS6, 480)
};

/* 7. EDM/Game: Undertale - Megalovania opening riff */
static const note_t t_megalovania[] = {
    N(D6, 95), N(D6, 95), N(D7, 190), N(A6, 260), N(GS6, 180), N(G6, 180), N(F6, 180), N(D6, 95), N(F6, 95), N(G6, 95),
    N(C6, 95), N(C6, 95), N(D7, 190), N(A6, 260), N(GS6, 180), N(G6, 180), N(F6, 180), N(D6, 95), N(F6, 95), N(G6, 95),
    N(B5, 95), N(B5, 95), N(D7, 190), N(A6, 260), N(GS6, 180), N(G6, 180), N(F6, 180), N(D6, 95), N(F6, 95), N(G6, 95),
    N(AS5, 95), N(AS5, 95), N(D7, 190), N(A6, 260), N(GS6, 180), N(G6, 180), N(F6, 180), N(D6, 95), N(F6, 95), N(G6, 160)
};

/* 8. Chinese Pop: Gu Yong Zhe chorus */
static const note_t t_guyongzhe[] = {
    N(A5, 200), N(C6, 200), N(D6, 240), N(C6, 180), N(D6, 200), N(C6, 180), N(A5, 360), N(R, 80),
    N(A5, 200), N(C6, 200), N(D6, 240), N(C6, 180), N(D6, 200), N(E6, 220), N(D6, 360), N(R, 80),
    N(A5, 200), N(C6, 200), N(D6, 240), N(C6, 180), N(D6, 200), N(E6, 200), N(G6, 360), N(R, 80),
    N(G6, 200), N(E6, 200), N(D6, 220), N(C6, 220), N(A5, 480)
};

/* 9. Chinese Pop: Qi Feng Le chorus */
static const note_t t_qifengle[] = {
    N(E6, 180), N(D6, 180), N(E6, 180), N(G6, 220), N(A6, 240), N(G6, 180), N(E6, 180), N(D6, 180), N(C6, 180), N(D6, 340), N(R, 80),
    N(E6, 180), N(D6, 180), N(E6, 180), N(G6, 220), N(A6, 240), N(G6, 180), N(E6, 200), N(D6, 340), N(R, 80),
    N(C6, 180), N(D6, 180), N(E6, 200), N(G6, 300), N(R, 60),
    N(E6, 180), N(D6, 180), N(C6, 200), N(D6, 300), N(R, 60),
    N(C6, 180), N(D6, 180), N(E6, 220), N(C6, 460)
};

/* 10. Chinese Pop: Qing Tian (Sunny Day) chorus */
static const note_t t_qingtian[] = {
    N(B5, 190), N(B5, 190), N(B5, 190), N(B5, 190), N(A5, 190), N(B5, 190),
    N(D6, 200), N(D6, 190), N(D6, 190), N(D6, 190), N(B5, 360), N(R, 80),
    N(A5, 190), N(B5, 190), N(D6, 200), N(D6, 190), N(D6, 190), N(B5, 220),
    N(A5, 190), N(B5, 190), N(A5, 190), N(G5, 190), N(A5, 190), N(G5, 200), N(FS5, 420)
};

/* 11. Chinese Pop: Dao Xiang chorus */
static const note_t t_daoxiang[] = {
    N(CS6, 170), N(CS6, 170), N(CS6, 170), N(CS6, 170), N(CS6, 170), N(CS6, 170),
    N(B5, 170),  N(A5, 170),  N(B5, 170),  N(CS6, 190), N(B5, 190),  N(A5, 320), N(R, 80),
    N(B5, 170),  N(CS6, 170), N(E6, 200),  N(E6, 170),  N(E6, 170),  N(CS6, 190),
    N(B5, 170),  N(A5, 170),  N(B5, 190),  N(A5, 340), N(R, 80),
    N(CS6, 170), N(CS6, 170), N(CS6, 170), N(CS6, 170), N(B5, 170), N(A5, 170),
    N(B5, 170),  N(CS6, 190), N(B5, 190),  N(A5, 190),  N(FS5, 420)
};

/* 12. Anime: Bad Apple!! fast 8-bit motif */
static const note_t t_bad_apple[] = {
    N(E6, 120), N(FS6, 120), N(G6, 120), N(A6, 120), N(B6, 240), N(E7, 120), N(D7, 120),
    N(B6, 240), N(E6, 240), N(B6, 120), N(A6, 120), N(G6, 120), N(FS6, 120),
    N(E6, 120), N(FS6, 120), N(G6, 120), N(A6, 120), N(B6, 240), N(A6, 120), N(G6, 120),
    N(FS6, 120), N(E6, 120), N(FS6, 120), N(G6, 120), N(FS6, 120), N(E6, 120), N(DS6, 120), N(FS6, 240)
};

/* 13. Modern Rock: Pachelbel Canon Rock climax */
static const note_t t_kanon_rock[] = {
    N(FS6, 280), N(E6, 280), N(D6, 280), N(CS6, 280),
    N(B5, 280),  N(A5, 280), N(B5, 280), N(CS6, 280),
    N(D6, 120),  N(FS6, 120), N(A6, 120), N(G6, 120), N(FS6, 120), N(D6, 120), N(FS6, 120), N(E6, 120),
    N(D6, 120),  N(B5, 120),  N(D6, 120), N(A6, 120), N(G6, 120),  N(B6, 120), N(A6, 120),  N(G6, 120),
    N(FS6, 140), N(D6, 140),  N(E6, 140), N(CS6, 140), N(D6, 460)
};

static const tune_t g_tunes[] = {
    { "boot_ok",     t_boot_ok,     ARR_LEN(t_boot_ok) },
    { "resolved",    t_resolved,    ARR_LEN(t_resolved) },
    { "mario",       t_mario,       ARR_LEN(t_mario) },
    { "imperial",    t_imperial,    ARR_LEN(t_imperial) },
    { "coffin",      t_coffin,      ARR_LEN(t_coffin) },
    { "faded",       t_faded,       ARR_LEN(t_faded) },
    { "megalovania", t_megalovania, ARR_LEN(t_megalovania) },
    { "guyongzhe",   t_guyongzhe,   ARR_LEN(t_guyongzhe) },
    { "qifengle",    t_qifengle,    ARR_LEN(t_qifengle) },
    { "qingtian",    t_qingtian,    ARR_LEN(t_qingtian) },
    { "daoxiang",    t_daoxiang,    ARR_LEN(t_daoxiang) },
    { "bad_apple",   t_bad_apple,   ARR_LEN(t_bad_apple) },
    { "kanon_rock",  t_kanon_rock,  ARR_LEN(t_kanon_rock) }
};

static char g_active_name[24];
static const tune_t *g_active_tune;
static uint16_t g_note_idx;
static unsigned g_phase;
static uint16_t g_lfsr;
static uint32_t g_deadline;
static int g_running;
static int g_looping;
static int g_mode; /* 0 = note table, 1 = siren_dual, 2 = c4_bomb */
static unsigned g_freq_now;

static const tune_t *find_tune(const char *name)
{
    unsigned i;
    if (!name) return NULL;
    for (i = 0; i < sizeof(g_tunes) / sizeof(g_tunes[0]); ++i) {
        if (!strcmp(name, g_tunes[i].name)) return &g_tunes[i];
    }
    return NULL;
}

void sl_melody_init(void)
{
    sl_melody_stop();
}

int sl_melody_is_valid(const char *name)
{
    if (!name || !name[0]) return 0;
    if (!strcmp(name, "siren_dual") || !strcmp(name, "c4_bomb")) return 1;
    return find_tune(name) != NULL;
}

void sl_melody_stop(void)
{
    g_active_name[0] = '\0';
    g_active_tune = NULL;
    g_note_idx = 0;
    g_phase = 0;
    g_running = 0;
    g_looping = 0;
    g_mode = 0;
    g_freq_now = 0;
}

int sl_melody_start(const char *name, int loop, uint32_t now)
{
    if (!sl_melody_is_valid(name)) return -1;
    strncpy(g_active_name, name, sizeof(g_active_name) - 1U);
    g_active_name[sizeof(g_active_name) - 1U] = '\0';
    if (!strcmp(name, "siren_dual")) {
        g_mode = 1;
        g_active_tune = NULL;
    } else if (!strcmp(name, "c4_bomb")) {
        g_mode = 2;
        g_active_tune = NULL;
    } else {
        g_mode = 0;
        g_active_tune = find_tune(name);
    }
    g_note_idx = 0;
    g_phase = 0;
    g_lfsr = 0xACE1U;
    g_deadline = now;
    g_running = 1;
    g_looping = (loop != 0);
    g_freq_now = 0;
    return 0;
}

int sl_melody_active(void)
{
    return g_running;
}

const char *sl_melody_name(void)
{
    return g_active_name;
}

int sl_melody_tick(uint32_t now, unsigned *out_freq_hz, int *out_finished)
{
    unsigned hz = 0;
    int done = 0;

    if (out_finished) *out_finished = 0;
    if (!out_freq_hz) return 0;
    if (!g_running) {
        *out_freq_hz = 0;
        return 0;
    }
    if ((int32_t)(now - g_deadline) < 0) {
        *out_freq_hz = g_freq_now;
        return 0;
    }

    if (g_mode == 1) {
        /* Industrial dual-tone siren: 2400 Hz <-> 3200 Hz */
        hz = (g_phase++ & 1U) ? 3200U : 2400U;
        g_deadline = now + 120U;
    } else if (g_mode == 2) {
        /* CS:GO C4 bomb: 10 accelerating 2800Hz beeps -> 10 panic beeps -> LFSR explosion sweep */
        static const uint16_t gaps[10] = { 860, 680, 520, 390, 280, 200, 140, 100, 75, 55 };
        if (g_phase < 20U) {
            if ((g_phase & 1U) == 0U) {
                hz = 2800U;
                g_deadline = now + 85U;
            } else {
                hz = 0U;
                g_deadline = now + gaps[g_phase >> 1];
            }
            ++g_phase;
        } else if (g_phase < 40U) {
            if ((g_phase & 1U) == 0U) {
                hz = 2800U;
                g_deadline = now + 45U;
            } else {
                hz = 0U;
                g_deadline = now + 40U;
            }
            ++g_phase;
        } else if (g_phase < 76U) {
            unsigned rem = 76U - g_phase;
            uint16_t bit = (uint16_t)(((g_lfsr >> 0) ^ (g_lfsr >> 2) ^ (g_lfsr >> 3) ^ (g_lfsr >> 5)) & 1U);
            g_lfsr = (uint16_t)((g_lfsr >> 1) | (bit << 15));
            hz = 622U + (unsigned)((((uint32_t)(g_lfsr % 2500U)) * rem) / 36U);
            g_deadline = now + 20U;
            ++g_phase;
        } else {
            g_running = 0;
            done = 1;
            hz = 0U;
        }
    } else if (g_active_tune != NULL) {
        if (g_phase == 1U) {
            /* Brief 18ms articulation silence after a sounded note */
            hz = 0U;
            g_deadline = now + 18U;
            g_phase = 2U;
        } else {
            if (g_phase == 2U) {
                ++g_note_idx;
                g_phase = 0U;
            }
            if (g_note_idx >= g_active_tune->count) {
                if (g_looping) {
                    g_note_idx = 0;
                } else {
                    g_running = 0;
                    done = 1;
                    hz = 0U;
                }
            }
            if (g_running) {
                const note_t *n = &g_active_tune->notes[g_note_idx];
                hz = n->hz;
                g_deadline = now + n->ms;
                /* Skip articulation gap if this entry is already a rest */
                g_phase = (hz == 0U) ? 2U : 1U;
            }
        }
    } else {
        g_running = 0;
        done = 1;
        hz = 0U;
    }

    g_freq_now = hz;
    *out_freq_hz = hz;
    if (out_finished) *out_finished = done;
    return 1;
}
