#ifndef HARDWARE_CMD_DEDUP_H
#define HARDWARE_CMD_DEDUP_H
#define CMD_DEDUP_CAPACITY 16
#define CMD_ID_MAX_LENGTH 64
typedef struct { char ids[CMD_DEDUP_CAPACITY][CMD_ID_MAX_LENGTH]; unsigned char next, count; } cmd_dedup_t;
void cmd_dedup_init(cmd_dedup_t *dedup);
int cmd_dedup_seen(const cmd_dedup_t *dedup, const char *cmd_id);
int cmd_dedup_remember(cmd_dedup_t *dedup, const char *cmd_id);
#endif
