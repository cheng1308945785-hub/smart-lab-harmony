#ifndef HARDWARE_EDGE_ALARM_FSM_H
#define HARDWARE_EDGE_ALARM_FSM_H

typedef enum { EDGE_NORMAL = 0, EDGE_PENDING_ALARM, EDGE_ALARM, EDGE_RECOVERY } edge_alarm_state_t;
typedef struct {
    edge_alarm_state_t state;
    unsigned int over_count, recovery_count, debounce_n, recovery_m;
    unsigned long manual_override_until_ms;
    float high_threshold, hysteresis, critical_margin;
} edge_alarm_fsm_t;
void edge_alarm_init(edge_alarm_fsm_t *fsm, float high_threshold, float hysteresis,
                     float critical_margin, unsigned int debounce_n, unsigned int recovery_m);
void edge_alarm_manual_override(edge_alarm_fsm_t *fsm, unsigned long now_ms, unsigned long duration_ms);
edge_alarm_state_t edge_alarm_update(edge_alarm_fsm_t *fsm, float value, int valid, unsigned long now_ms);
int edge_alarm_output_allowed(const edge_alarm_fsm_t *fsm, unsigned long now_ms, int critical);

#endif
