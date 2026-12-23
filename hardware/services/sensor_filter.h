#ifndef HARDWARE_SENSOR_FILTER_H
#define HARDWARE_SENSOR_FILTER_H

#define SENSOR_MEDIAN_WINDOW 3
#define SENSOR_AVERAGE_WINDOW 5
typedef enum { SENSOR_QUALITY_WARMING_UP = 0, SENSOR_QUALITY_OK, SENSOR_QUALITY_INVALID } sensor_quality_t;
typedef struct {
    float median_values[SENSOR_MEDIAN_WINDOW];
    float average_values[SENSOR_AVERAGE_WINDOW];
    unsigned char median_count, median_next, average_count, average_next;
    unsigned long mq2_warmup_started_ms;
    unsigned long mq2_warmup_ms;
} sensor_filter_t;

void sensor_filter_init(sensor_filter_t *filter, unsigned long now_ms, unsigned long mq2_warmup_ms);
sensor_quality_t sensor_filter_push(sensor_filter_t *filter, float raw, float min_value, float max_value,
                                    unsigned long now_ms, int is_mq2, float *filtered);

#endif
