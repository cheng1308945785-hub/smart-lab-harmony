#include "cmd_dedup.h"
#include <string.h>
void cmd_dedup_init(cmd_dedup_t *dedup) { if (dedup != 0) { memset(dedup, 0, sizeof(*dedup)); } }
int cmd_dedup_seen(const cmd_dedup_t *dedup, const char *cmd_id) {
    unsigned int i;
    if (dedup == 0 || cmd_id == 0) return 0;
    for (i = 0; i < dedup->count; ++i) if (strcmp(dedup->ids[i], cmd_id) == 0) return 1;
    return 0;
}
int cmd_dedup_remember(cmd_dedup_t *dedup, const char *cmd_id) {
    size_t n;
    if (dedup == 0 || cmd_id == 0 || cmd_dedup_seen(dedup, cmd_id)) return 0;
    n = strlen(cmd_id); if (n == 0 || n >= CMD_ID_MAX_LENGTH) return 0;
    memcpy(dedup->ids[dedup->next], cmd_id, n + 1U);
    dedup->next = (unsigned char)((dedup->next + 1U) % CMD_DEDUP_CAPACITY);
    if (dedup->count < CMD_DEDUP_CAPACITY) ++dedup->count;
    return 1;
}
