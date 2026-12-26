#include "smartlab.h"
#include "cmd_dedup.h"
#include "MQTTPacket.h"
#include "lwip/sockets.h"
#include <errno.h>
#include <netdb.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef closesocket
#define closesocket close
#endif

static unsigned short next_packet_id = 1;
static cmd_dedup_t command_dedup;
static int command_dedup_ready = 0;
static unsigned char g_mqtt_packet[SL_MQTT_BUFFER];
static unsigned char g_mqtt_rx[SL_MQTT_BUFFER];

static unsigned short packet_id(void)
{
    if (++next_packet_id == 0) next_packet_id = 1;
    return next_packet_id;
}

static int recv_full(int fd, void *buffer, size_t length)
{
    unsigned char *p = (unsigned char *)buffer;
    while (length) {
        int n = recv(fd, p, length, 0);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        p += n;
        length -= (size_t)n;
    }
    return 0;
}

static int mqtt_read_packet(int fd, unsigned char *packet, size_t capacity, size_t *length)
{
    unsigned char first, encoded;
    unsigned multiplier = 1, remaining = 0, count = 0, value;
    size_t header_length = 2;
    if (recv_full(fd, &first, 1)) return -1;
    packet[0] = first;
    do {
        if (count++ == 4 || recv_full(fd, &encoded, 1)) return -1;
        if (remaining > 268435455U / multiplier) return -1;
        remaining += (unsigned)(encoded & 127U) * multiplier;
        multiplier *= 128U;
    } while (encoded & 128U);
    if (remaining + 5U > capacity) return -1;
    value = remaining;
    header_length = 1;
    do {
        packet[header_length++] = (unsigned char)((value % 128U) | (value >= 128U ? 128U : 0U));
        value /= 128U;
    } while (value);
    if (recv_full(fd, packet + header_length, remaining)) return -1;
    *length = header_length + remaining;
    return 0;
}

static int mqtt_publish(int fd, const char *topic, const void *payload, size_t payload_length,
                        int qos, int retained, unsigned short id)
{
    MQTTString name = MQTTString_initializer;
    int length;
    name.cstring = (char *)topic;
    length = MQTTSerialize_publish(g_mqtt_packet, sizeof(g_mqtt_packet), 0, qos, retained, id,
                                   name, (unsigned char *)payload, (int)payload_length);
    return length > 0 ? sl_send_all(fd, g_mqtt_packet, (size_t)length) : -1;
}

static int mqtt_publish_json(int fd, const char *topic, cJSON *object, int qos, int retained)
{
    char *text = cJSON_PrintUnformatted(object);
    int result;
    if (!text) return -1;
    result = mqtt_publish(fd, topic, text, strlen(text), qos, retained, packet_id());
    free(text);
    return result;
}

static void add_reading(cJSON *array, const char *key, const char *unit, const sl_reading_t *reading)
{
    cJSON *item = cJSON_CreateObject();
    const char *quality = reading->quality == SENSOR_QUALITY_OK ? "ok" :
                          reading->quality == SENSOR_QUALITY_WARMING_UP ? "warming_up" : "invalid";
    double rounded = (!strcmp(key, "temp") || !strcmp(key, "humi"))
        ? ((double)((long)(reading->value * 10.0f + (reading->value >= 0.0f ? 0.5f : -0.5f))) / 10.0)
        : (double)((long)(reading->value + (reading->value >= 0.0f ? 0.5f : -0.5f)));
    double raw_rounded = (!strcmp(key, "temp") || !strcmp(key, "humi"))
        ? ((double)((long)(reading->raw * 10.0f + (reading->raw >= 0.0f ? 0.5f : -0.5f))) / 10.0)
        : (double)((long)(reading->raw + (reading->raw >= 0.0f ? 0.5f : -0.5f)));
    if (!item) return;
    cJSON_AddStringToObject(item, "sensorKey", key);
    cJSON_AddNumberToObject(item, "value", rounded);
    cJSON_AddStringToObject(item, "unit", unit);
    cJSON_AddNumberToObject(item, "rawValue", raw_rounded);
    cJSON_AddStringToObject(item, "quality", quality);
    cJSON_AddItemToArray(array, item);
}

static cJSON *telemetry_payload(void)
{
    cJSON *root = cJSON_CreateObject(), *readings = cJSON_CreateArray();
    char sample_id[80];
    uint32_t seq;
    if (!root || !readings) { cJSON_Delete(root); cJSON_Delete(readings); return NULL; }
    osMutexAcquire(g_sl.mutex, osWaitForever);
    seq = ++g_sl.seq;
    snprintf(sample_id, sizeof(sample_id), "%s-%lu", g_sl.boot_id, (unsigned long)seq);
    cJSON_AddStringToObject(root, "sampleId", sample_id);
    cJSON_AddStringToObject(root, "bootId", g_sl.boot_id);
    cJSON_AddNumberToObject(root, "seq", seq);
    cJSON_AddStringToObject(root, "boardProfile", SL_PROFILE);
#ifdef SMARTLAB_NODE_ENV
    add_reading(readings, "temp", "C", &g_sl.readings[0]);
    add_reading(readings, "humi", "%", &g_sl.readings[1]);
    add_reading(readings, "smoke", "adc", &g_sl.readings[2]);
#else
    add_reading(readings, "light", "adc", &g_sl.readings[0]);
    add_reading(readings, "pir", "state", &g_sl.readings[1]);
#endif
    osMutexRelease(g_sl.mutex);
    cJSON_AddItemToObject(root, "readings", readings);
    return root;
}

static int publish_command_result(int fd, const cJSON *command, int duplicate)
{
    cJSON *result = cJSON_CreateObject(), *actual = NULL;
    cJSON *cmd_id = cJSON_GetObjectItemCaseSensitive(command, "cmdId");
    cJSON *key = cJSON_GetObjectItemCaseSensitive(command, "actuatorKey");
    const cJSON *desired = cJSON_GetObjectItemCaseSensitive(command, "desiredState");
    const char *code = duplicate ? "DUPLICATE_COMMAND" : "VALIDATION_ERROR";
    int succeeded = 0;
    char topic[160];
    if (!result || !cJSON_IsString(cmd_id)) { cJSON_Delete(result); return -1; }
    if (duplicate) {
        if (cJSON_IsString(key)) {
            osMutexAcquire(g_sl.mutex, osWaitForever);
            actual = sl_board_actual(key->valuestring);
            osMutexRelease(g_sl.mutex);
        }
        succeeded = 1;
        code = "DUPLICATE_IGNORED";
    } else if (cJSON_IsString(key)) {
        osMutexAcquire(g_sl.mutex, osWaitForever);
        succeeded = sl_board_command(key->valuestring, desired, &actual, &code) == 0;
        osMutexRelease(g_sl.mutex);
    }
    cJSON_AddStringToObject(result, "cmdId", cmd_id->valuestring);
    cJSON_AddStringToObject(result, "status", succeeded ? "succeeded" : "failed");
    cJSON_AddStringToObject(result, "resultCode", code);
    cJSON_AddStringToObject(result, "resultMessage", duplicate ? "duplicate command ignored" : (succeeded ? "command applied" : code));
    if (!actual) actual = cJSON_CreateObject();
    cJSON_AddItemToObject(result, "actualState", actual);
    snprintf(topic, sizeof(topic), "lab/v1/devices/%s/command-results", g_config.device_id);
    succeeded = mqtt_publish_json(fd, topic, result, 1, 0);
    cJSON_Delete(result);
    return succeeded;
}

static int handle_publish(int fd, unsigned char *packet, size_t length)
{
    int dup, qos, retained, packet_id_value, payload_length;
    MQTTString topic = MQTTString_initializer;
    unsigned char *payload = NULL;
    cJSON *json, *cmd;
    if ((packet[0] >> 4) != PUBLISH) return 0;
    if (MQTTDeserialize_publish(&dup, &qos, &retained, &packet_id_value, &topic,
                                &payload, &payload_length, packet, (int)length) != 1) return -1;
    if (qos == 1) {
        unsigned char ack[16];
        int n = MQTTSerialize_ack(ack, sizeof(ack), PUBACK, 0, (unsigned short)packet_id_value);
        if (n <= 0 || sl_send_all(fd, ack, (size_t)n)) return -1;
    }
    if (!topic.lenstring.data || topic.lenstring.len <= 0 || payload_length <= 0 || payload_length >= SL_MQTT_BUFFER) return 0;
    json = cJSON_ParseWithLength((const char *)payload, (size_t)payload_length);
    if (!json) return 0;
    if ((topic.lenstring.len >= (int)(sizeof("/commands") - 1) &&
         !memcmp(topic.lenstring.data + topic.lenstring.len - (sizeof("/commands") - 1),
                 "/commands", sizeof("/commands") - 1)) && cJSON_IsObject(json)) {
        cmd = cJSON_GetObjectItemCaseSensitive(json, "cmdId");
        if (cJSON_IsString(cmd)) {
            int duplicate = cmd_dedup_seen(&command_dedup, cmd->valuestring);
            if (!duplicate) cmd_dedup_remember(&command_dedup, cmd->valuestring);
            publish_command_result(fd, json, duplicate);
        }
    } else if ((topic.lenstring.len >= (int)(sizeof("/thresholds") - 1) &&
                !memcmp(topic.lenstring.data + topic.lenstring.len - (sizeof("/thresholds") - 1),
                        "/thresholds", sizeof("/thresholds") - 1)) && cJSON_IsObject(json)) {
        osMutexAcquire(g_sl.mutex, osWaitForever);
        sl_board_threshold(json);
        osMutexRelease(g_sl.mutex);
    } else if (topic.lenstring.len >= (int)(sizeof("/state") - 1) &&
               !memcmp(topic.lenstring.data + topic.lenstring.len - (sizeof("/state") - 1),
                       "/state", sizeof("/state") - 1) &&
               cJSON_IsObject(json)) {
        cJSON *mode = cJSON_GetObjectItemCaseSensitive(json, "controlMode");
        if (cJSON_IsString(mode)) {
            int manual = !strcmp(mode->valuestring, "manual");
            if (manual || !strcmp(mode->valuestring, "auto")) {
                osMutexAcquire(g_sl.mutex, osWaitForever);
                sl_board_set_mode(manual);
                osMutexRelease(g_sl.mutex);
            }
        }
    }
    cJSON_Delete(json);
    return 0;
}

static int mqtt_connect_socket(void)
{
    struct addrinfo hints, *result = NULL, *entry;
    int fd = -1;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(g_config.mqtt_host, g_config.mqtt_port, &hints, &result) != 0) return -1;
    for (entry = result; entry; entry = entry->ai_next) {
        struct timeval io_timeout = { 5, 0 };
        fd = socket(entry->ai_family, entry->ai_socktype, entry->ai_protocol);
        if (fd >= 0) {
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &io_timeout, sizeof(io_timeout));
            setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &io_timeout, sizeof(io_timeout));
            if (connect(fd, entry->ai_addr, entry->ai_addrlen) == 0) break;
            closesocket(fd);
            fd = -1;
        }
    }
    freeaddrinfo(result);
    return fd;
}

static int mqtt_handshake(int fd)
{
    MQTTPacket_connectData data = MQTTPacket_connectData_initializer;
    MQTTString will_topic = MQTTString_initializer, will_message = MQTTString_initializer;
    MQTTString username = MQTTString_initializer, password = MQTTString_initializer;
    int length, i;
    unsigned char connack = 0, session_present = 0;
    char availability[160], names[3][160];
    MQTTString topics[3] = { MQTTString_initializer, MQTTString_initializer, MQTTString_initializer };
    int qos[3] = { 1, 1, 1 };
    snprintf(availability, sizeof(availability), "lab/v1/devices/%s/availability", g_config.device_id);
    data.MQTTVersion = 4;
    data.clientID.cstring = g_config.device_id;
    username.cstring = g_config.device_id; password.cstring = g_config.device_token;
    data.username = username; data.password = password; data.keepAliveInterval = 30; data.cleansession = 1;
    data.willFlag = 1; will_topic.cstring = availability; will_message.cstring = "offline";
    data.will.topicName = will_topic; data.will.message = will_message; data.will.qos = 1; data.will.retained = 1;
    length = MQTTSerialize_connect(g_mqtt_packet, sizeof(g_mqtt_packet), &data);
    if (length <= 0 || sl_send_all(fd, g_mqtt_packet, (size_t)length)) return -1;
    { size_t received = 0; if (mqtt_read_packet(fd, g_mqtt_packet, sizeof(g_mqtt_packet), &received)) return -1; length = (int)received; }
    if (MQTTDeserialize_connack(&session_present, &connack, g_mqtt_packet, length) != 1 || connack != 0) return -1;
    for (i = 0; i < 3; ++i) {
        snprintf(names[i], sizeof(names[i]), "lab/v1/devices/%s/%s", g_config.device_id,
                 i == 0 ? "commands" : i == 1 ? "thresholds" : "state");
        topics[i].cstring = names[i];
    }
    length = MQTTSerialize_subscribe(g_mqtt_packet, sizeof(g_mqtt_packet), 0, packet_id(), 3, topics, qos);
    if (length <= 0 || sl_send_all(fd, g_mqtt_packet, (size_t)length)) return -1;
    return mqtt_publish(fd, availability, "online", 6, 1, 1, packet_id());
}

void sl_mqtt_run(void)
{
    uint32_t next_telemetry, last_telemetry = 0, last_ping = sl_millis();
    float last_v0 = -999.0f, last_v2 = -999.0f;
    int last_alarm = -1;
    int fd;
    unsigned char *packet = g_mqtt_rx;
    if (!command_dedup_ready) {
        cmd_dedup_init(&command_dedup);
        command_dedup_ready = 1;
    }
    fd = mqtt_connect_socket();
    if (fd < 0 || mqtt_handshake(fd)) {
        if (fd >= 0) closesocket(fd);
        osMutexAcquire(g_sl.mutex, osWaitForever);
        g_sl.mqtt_up = 0;
        osMutexRelease(g_sl.mutex);
        return;
    }
    osMutexAcquire(g_sl.mutex, osWaitForever); g_sl.mqtt_up = 1; sl_board_on_mqtt_connected(); osMutexRelease(g_sl.mutex);
    printf("SmartLab MQTT connected to %s:%s as %s\n", g_config.mqtt_host, g_config.mqtt_port, g_config.device_id);
    next_telemetry = sl_millis();
    while (!g_sl.provision_requested && sl_wifi_alive()) {
        uint32_t now = sl_millis();
        struct timeval timeout = { 0, 200000 };
        fd_set readfds;
        int ready, cov_burst = 0;
        float cur_v0, cur_v2;
        int cur_alarm;
        osMutexAcquire(g_sl.mutex, osWaitForever);
        cur_v0 = g_sl.readings[0].value;
        cur_v2 = g_sl.readings[2].value;
        cur_alarm = g_sl.alarm;
        osMutexRelease(g_sl.mutex);
        if (last_alarm >= 0 && (uint32_t)(now - last_telemetry) >= 1500U) {
            float d0 = cur_v0 - last_v0; if (d0 < 0.0f) d0 = -d0;
            float d2 = cur_v2 - last_v2; if (d2 < 0.0f) d2 = -d2;
#ifdef SMARTLAB_NODE_ENV
            if (cur_alarm != last_alarm || d0 >= 0.6f || d2 >= 35.0f) cov_burst = 1;
#else
            if (cur_alarm != last_alarm || d0 >= 60.0f) cov_burst = 1;
#endif
        }
        if ((int32_t)(now - next_telemetry) >= 0 || cov_burst) {
            cJSON *telemetry = telemetry_payload();
            char topic[160];
            snprintf(topic, sizeof(topic), "lab/v1/devices/%s/telemetry", g_config.device_id);
            if (!telemetry || mqtt_publish_json(fd, topic, telemetry, 1, 0)) { cJSON_Delete(telemetry); break; }
            cJSON_Delete(telemetry);
            last_v0 = cur_v0; last_v2 = cur_v2; last_alarm = cur_alarm;
            last_telemetry = now;
            next_telemetry = now + SL_TELEMETRY_MS;
        }
        if ((uint32_t)(now - last_ping) >= 15000U) {
            int n = MQTTSerialize_pingreq(packet, SL_MQTT_BUFFER);
            if (n <= 0 || sl_send_all(fd, packet, (size_t)n)) break;
            last_ping = now;
        }
        FD_ZERO(&readfds); FD_SET(fd, &readfds);
        ready = select(fd + 1, &readfds, NULL, NULL, &timeout);
        if (ready < 0 && errno != EINTR) break;
        if (ready > 0 && FD_ISSET(fd, &readfds)) {
            size_t received = 0;
            if (mqtt_read_packet(fd, packet, SL_MQTT_BUFFER, &received)) break;
            if ((packet[0] >> 4) != PINGRESP && (packet[0] >> 4) != PUBACK && (packet[0] >> 4) != SUBACK && handle_publish(fd, packet, received)) break;
        }
    }
    shutdown(fd, SHUT_RDWR); closesocket(fd);
    osMutexAcquire(g_sl.mutex, osWaitForever); g_sl.mqtt_up = 0; osMutexRelease(g_sl.mutex);
}
