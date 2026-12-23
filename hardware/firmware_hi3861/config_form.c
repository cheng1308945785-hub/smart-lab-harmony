#include "smartlab_config.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void sl_config_defaults(sl_config_t *c)
{
    memset(c, 0, sizeof(*c));
    strcpy(c->mqtt_host, "frp-cat.com");
    strcpy(c->mqtt_port, "44315");
    strcpy(c->device_id, SL_DEFAULT_ID);
    strcpy(c->device_token, "demo-device-token-" SL_DEFAULT_ID);
}

static int hex_digit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int sl_url_decode(const char *in, size_t n, char *out, size_t cap)
{
    size_t i, used = 0;
    if (!in || !out || !cap) return -1;
    for (i = 0; i < n; ++i) {
        unsigned char c = (unsigned char)in[i];
        if (c == '%') {
            int a, b;
            if (i + 2 >= n || (a = hex_digit(in[i + 1])) < 0 ||
                (b = hex_digit(in[i + 2])) < 0) return -1;
            c = (unsigned char)((a << 4) | b);
            i += 2;
        } else if (c == '+') c = ' ';
        if (c == 0 || c < 32 || c == 127 || used + 1 >= cap) return -1;
        out[used++] = (char)c;
    }
    out[used] = '\0';
    return 0;
}

int sl_config_valid(const sl_config_t *c)
{
    size_t i, pass_len = strlen(c->wifi_pass);
    unsigned long port;
    char *end;
    if (!c->mqtt_host[0] || !c->device_id[0] || !c->device_token[0] ||
        !c->mqtt_port[0]) return 0;
    if (pass_len && (pass_len < 8 || pass_len > 63)) return 0;
    for (i = 0; c->mqtt_port[i]; ++i)
        if (c->mqtt_port[i] < '0' || c->mqtt_port[i] > '9') return 0;
    port = strtoul(c->mqtt_port, &end, 10);
    if (*end || port < 1 || port > 65535) return 0;
    for (i = 0; c->device_id[i]; ++i) {
        char ch = c->device_id[i];
        if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
              (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return 0;
    }
    for (i = 0; c->mqtt_host[i]; ++i) {
        char ch = c->mqtt_host[i];
        if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
              (ch >= '0' && ch <= '9') || ch == '.' || ch == '-')) return 0;
    }
    return 1;
}

int sl_config_parse_form(const char *form, size_t length, sl_config_t *config)
{
    sl_config_t next = *config;
    size_t offset = 0;
    unsigned seen = 0;
    while (offset < length) {
        const char *part = form + offset;
        const char *amp = memchr(part, '&', length - offset);
        size_t n = amp ? (size_t)(amp - part) : length - offset;
        const char *eq = memchr(part, '=', n);
        char key[24];
        char *target = NULL;
        size_t capacity = 0;
        unsigned bit = 0;
        if (!eq || sl_url_decode(part, (size_t)(eq - part), key, sizeof(key))) return -1;
#define FIELD(name, index) if (!strcmp(key, #name)) { target = next.name; capacity = sizeof(next.name); bit = 1U << index; }
        FIELD(wifi_ssid, 0)
        else FIELD(wifi_pass, 1)
        else FIELD(mqtt_host, 2)
        else FIELD(mqtt_port, 3)
        else FIELD(device_id, 4)
        else FIELD(device_token, 5)
#undef FIELD
        if (!target || (seen & bit) ||
            sl_url_decode(eq + 1, n - (size_t)(eq + 1 - part), target, capacity)) return -1;
        seen |= bit;
        offset += n + (amp ? 1U : 0U);
    }
    if (seen != 63U || !sl_config_valid(&next) || !next.wifi_ssid[0]) return -1;
    *config = next;
    return 0;
}
