#include "sensor_filter.h"

static void sort_values(float values[3], unsigned int count) {
    float t;
    unsigned int i, j;
    for (i = 0; i < count; ++i) for (j = i + 1; j < count; ++j) {
        if (values[i] > values[j]) { t = values[i]; values[i] = values[j]; values[j] = t; }
    }
}

void sensor_filter_init(sensor_filter_t *filter, unsigned long now_ms, unsigned long mq2_warmup_ms) {
    unsigned int i;
    if (filter == 0) return;
    for (i = 0; i < SENSOR_MEDIAN_WINDOW; ++i) filter->median_values[i] = 0.0f;
    for (i = 0; i < SENSOR_AVERAGE_WINDOW; ++i) filter->average_values[i] = 0.0f;
    filter->median_count = filter->median_next = filter->average_count = filter->average_next = 0;
    filter->mq2_warmup_started_ms = now_ms;
    filter->mq2_warmup_ms = mq2_warmup_ms;
}

sensor_quality_t sensor_filter_push(sensor_filter_t *filter, float raw, float min_value, float max_value,
                                    unsigned long now_ms, int is_mq2, float *filtered) {
    float values[3], median, sum = 0.0f;
    unsigned int i;
    if (filter == 0 || filtered == 0 || raw != raw || raw < min_value || raw > max_value || min_value > max_value)
        return SENSOR_QUALITY_INVALID;
    filter->median_values[filter->median_next] = raw;
    filter->median_next = (unsigned char)((filter->median_next + 1U) % SENSOR_MEDIAN_WINDOW);
    if (filter->median_count < SENSOR_MEDIAN_WINDOW) ++filter->median_count;
    for (i = 0; i < filter->median_count; ++i) values[i] = filter->median_values[i];
    sort_values(values, filter->median_count);
    median = values[filter->median_count / 2U];
    filter->average_values[filter->average_next] = median;
    filter->average_next = (unsigned char)((filter->average_next + 1U) % SENSOR_AVERAGE_WINDOW);
    if (filter->average_count < SENSOR_AVERAGE_WINDOW) ++filter->average_count;
    for (i = 0; i < filter->average_count; ++i) sum += filter->average_values[i];
    *filtered = sum / (float)filter->average_count;
    if (is_mq2 && filter->mq2_warmup_ms) {
        if (now_ms - filter->mq2_warmup_started_ms < filter->mq2_warmup_ms)
            return SENSOR_QUALITY_WARMING_UP;
        filter->mq2_warmup_ms = 0; /* Stay ready across timer wraparound. */
    }
    return SENSOR_QUALITY_OK;
}
