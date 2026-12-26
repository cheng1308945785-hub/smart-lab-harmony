#ifndef BUZZER_MELODY_H
#define BUZZER_MELODY_H
#include <stdint.h>
void sl_melody_init(void);
int sl_melody_is_valid(const char *name);
int sl_melody_start(const char *name, int loop, uint32_t now);
void sl_melody_stop(void);
int sl_melody_active(void);
const char *sl_melody_name(void);
int sl_melody_tick(uint32_t now, unsigned *out_freq_hz, int *out_finished);
#endif
