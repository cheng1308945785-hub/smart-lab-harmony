#include "edge_alarm_fsm.h"

void edge_alarm_init(edge_alarm_fsm_t *fsm, float high_threshold, float hysteresis,
                     float critical_margin, unsigned int debounce_n, unsigned int recovery_m) {
    if (fsm == 0) return;
    fsm->state = EDGE_NORMAL; fsm->over_count = 0; fsm->recovery_count = 0;
    fsm->debounce_n = debounce_n ? debounce_n : 1U; fsm->recovery_m = recovery_m ? recovery_m : 1U;
    fsm->manual_override_until_ms = 0; fsm->high_threshold = high_threshold;
    fsm->hysteresis = hysteresis; fsm->critical_margin = critical_margin;
}
void edge_alarm_manual_override(edge_alarm_fsm_t *fsm, unsigned long now_ms, unsigned long duration_ms) {
    if (fsm != 0) fsm->manual_override_until_ms = now_ms + duration_ms;
}
edge_alarm_state_t edge_alarm_update(edge_alarm_fsm_t *fsm, float value, int valid, unsigned long now_ms) {
    int over, critical, recovered;
    if (fsm == 0 || !valid) return fsm ? fsm->state : EDGE_NORMAL;
    over = value > fsm->high_threshold;
    critical = value >= fsm->high_threshold + fsm->critical_margin;
    recovered = value <= fsm->high_threshold - fsm->hysteresis;
    if (critical) { fsm->state = EDGE_ALARM; fsm->over_count = fsm->debounce_n; fsm->recovery_count = 0; return fsm->state; }
    switch (fsm->state) {
        case EDGE_NORMAL:
            if (over) {
                fsm->over_count = 1;
                fsm->state = fsm->debounce_n <= 1U ? EDGE_ALARM : EDGE_PENDING_ALARM;
            }
            break;
        case EDGE_PENDING_ALARM:
            if (!over) { fsm->state = EDGE_NORMAL; fsm->over_count = 0; }
            else if (++fsm->over_count >= fsm->debounce_n) { fsm->state = EDGE_ALARM; fsm->recovery_count = 0; }
            break;
        case EDGE_ALARM:
            if (recovered) {
                if (fsm->recovery_m <= 1U) {
                    fsm->state = EDGE_NORMAL;
                    fsm->over_count = fsm->recovery_count = 0;
                } else {
                    fsm->state = EDGE_RECOVERY;
                    fsm->recovery_count = 1;
                }
            }
            break;
        case EDGE_RECOVERY:
            if (!recovered) { fsm->state = EDGE_ALARM; fsm->recovery_count = 0; }
            else if (++fsm->recovery_count >= fsm->recovery_m) { fsm->state = EDGE_NORMAL; fsm->recovery_count = 0; fsm->over_count = 0; }
            break;
        default: fsm->state = EDGE_NORMAL; break;
    }
    (void)now_ms;
    return fsm->state;
}
int edge_alarm_output_allowed(const edge_alarm_fsm_t *fsm, unsigned long now_ms, int critical) {
    if (fsm == 0) return 0;
    return critical || now_ms >= fsm->manual_override_until_ms;
}
