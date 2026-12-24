#include "smartlab.h"
#include "wifi_device.h"
#include "wifi_hotspot.h"
#include "lwip/netifapi.h"
#include "lwip/dhcp.h"
#include "lwip/ip4_addr.h"
#include "lwip/sockets.h"
#include <errno.h>
#include <stdio.h>
#include <string.h>

static int network_id = -1;
static struct netif *sta_netif;
static volatile int g_ap_active = 0;

static void on_hotspot_state(int state)
{
    printf("SmartLab SoftAP state=%d\n", state);
    g_ap_active = (state == WIFI_HOTSPOT_ACTIVE) ? 1 : 0;
}

static void on_hotspot_join(StationInfo *info)
{
    if (!info) return;
    printf("SmartLab SoftAP client joined %02X:%02X:%02X:%02X:%02X:%02X\n",
           info->macAddress[0], info->macAddress[1], info->macAddress[2],
           info->macAddress[3], info->macAddress[4], info->macAddress[5]);
}

static void on_hotspot_leave(StationInfo *info)
{
    if (!info) return;
    printf("SmartLab SoftAP client left reason=%d\n", info->disconnectedReason);
}

static WifiEvent g_ap_events = {
    .OnHotspotStateChanged = on_hotspot_state,
    .OnHotspotStaJoin = on_hotspot_join,
    .OnHotspotStaLeave = on_hotspot_leave,
};

int sl_send_all(int fd, const void *data, size_t size)
{
    const unsigned char *p = data;
    uint32_t started = sl_millis();
    while (size) {
        int n;
        if (g_sl.provision_requested && !g_sl.provisioning) return -1;
        if ((uint32_t)(sl_millis() - started) >= 5000U) return -1;
        n = send(fd, p, size, 0);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        p += n;
        size -= (size_t)n;
    }
    return 0;
}

int sl_wifi_alive(void)
{
    WifiLinkedInfo info;
    ip4_addr_t ip = {0}, mask = {0}, gw = {0};
    memset(&info, 0, sizeof(info));
    if (GetLinkedInfo(&info) != WIFI_SUCCESS || info.connState != WIFI_CONNECTED || !sta_netif) {
        return 0;
    }
    if (netifapi_netif_get_addr(sta_netif, &ip, &mask, &gw) != ERR_OK) {
        return 0;
    }
    return !ip4_addr_isany_val(ip);
}

int sl_wifi_connect(void)
{
    uint32_t started = sl_millis();
    WifiDeviceConfig config;
    if (sl_wifi_alive()) return 0;
    osMutexAcquire(g_sl.mutex, osWaitForever);
    g_sl.wifi_up = 0;
    osMutexRelease(g_sl.mutex);
    memset(&config, 0, sizeof(config));
    memcpy(config.ssid, g_config.wifi_ssid, strlen(g_config.wifi_ssid));
    memcpy(config.preSharedKey, g_config.wifi_pass, strlen(g_config.wifi_pass));
    config.securityType = g_config.wifi_pass[0] ? WIFI_SEC_TYPE_PSK : WIFI_SEC_TYPE_OPEN;
    EnableWifi();
    if (network_id < 0 && AddDeviceConfig(&config, &network_id) != WIFI_SUCCESS) network_id = -1;
    if (network_id >= 0) ConnectTo(network_id);
    while ((uint32_t)(sl_millis() - started) < 30000U) {
        WifiLinkedInfo info;
        if (g_sl.provision_requested) return -1;
        memset(&info, 0, sizeof(info));
        if (GetLinkedInfo(&info) == WIFI_SUCCESS && info.connState == WIFI_CONNECTED) {
            if (!sta_netif) {
                sta_netif = netifapi_netif_find("wlan0");
                if (sta_netif) netifapi_dhcp_start(sta_netif);
            }
            if (sl_wifi_alive()) {
                osMutexAcquire(g_sl.mutex, osWaitForever);
                g_sl.wifi_up = 1;
                osMutexRelease(g_sl.mutex);
                printf("SmartLab STA acquired an IP address\n");
                return 0;
            }
        }
        sl_sleep(200);
    }
    printf("STA failed for 30 seconds, opening recovery provisioning\n");
    return -1;
}

/* No saved passwords or tokens are reflected in HTML or written to UART. */
static const char portal_html[] =
    "<!doctype html><html lang=zh-CN><meta charset=utf-8>"
    "<meta name=viewport content='width=device-width,initial-scale=1'>"
    "<title>SmartLab 设备配网</title><style>"
    "*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#182230;"
    "font:16px system-ui,sans-serif;padding:28px 16px}main{max-width:460px;margin:auto;"
    "background:white;border:1px solid #e3e7ed;border-radius:20px;padding:26px}"
    "h1{font-size:25px;margin:0 0 10px}p{color:#596579;line-height:1.6}"
    "label{display:block;font-size:14px;margin-top:18px}input{width:100%;margin-top:7px;"
    "padding:12px;border:1px solid #ccd3de;border-radius:9px;font:inherit}"
    "button{width:100%;padding:14px;background:#245be7;border:0;border-radius:10px;"
    "color:white;font:inherit;margin-top:26px}small{color:#697589}</style>"
    "<main><h1>SmartLab 设备配网</h1><p>连接 2.4 GHz Wi-Fi，并设置服务器。保存成功后设备将自动重启。</p>"
    "<form action=/save method=post accept-charset=UTF-8 autocomplete=off>"
    "<label>Wi-Fi 名称<input name=wifi_ssid required maxlength=32></label>"
    "<label>Wi-Fi 密码<input name=wifi_pass type=password maxlength=63>"
    "<small>开放网络可留空，WPA2 密码为 8–63 字节</small></label>"
    "<label>MQTT 服务器<input name=mqtt_host value=frp-cat.com required maxlength=127></label>"
    "<label>MQTT 端口<input name=mqtt_port type=number min=1 max=65535 value=44315 required></label>"
    "<label>设备编号<input name=device_id value='" SL_DEFAULT_ID "' required maxlength=63></label>"
    "<label>设备令牌<input name=device_token type=password value='demo-device-token-" SL_DEFAULT_ID "'"
    " required maxlength=127></label><button>保存并重启</button></form>"
    "<p><small>仅在可信网络中配网。MQTT 使用 TCP 明文传输，请勿填写个人账号密码。</small></p></main></html>";

static void http_reply(int fd, int status, const char *html)
{
    char header[256];
    int n = snprintf(header, sizeof(header),
                     "HTTP/1.1 %d %s\r\nContent-Type: text/html; charset=utf-8\r\n"
                     "Content-Length: %u\r\nConnection: close\r\nCache-Control: no-store\r\n"
                     "X-Content-Type-Options: nosniff\r\n\r\n",
                     status, status == 200 ? "OK" : "Bad Request", (unsigned)strlen(html));
    if (n > 0 && (size_t)n < sizeof(header) && !sl_send_all(fd, header, (size_t)n))
        sl_send_all(fd, html, strlen(html));
}

/* An 8 KiB request limit and total deadline bound slow or malformed clients. */
static void http_client(int fd)
{
    char request[8192];
    size_t used = 0, header_size = 0, body_size = 0;
    char *header_end = NULL, *target, *space, *form;
    size_t form_size;
    uint32_t started = sl_millis();
    sl_config_t next = g_config;
    struct timeval timeout = {1, 0};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
    request[0] = 0;
    while ((uint32_t)(sl_millis() - started) < 5000U) {
        int n = recv(fd, request + used, sizeof(request) - used - 1, 0);
        if (n <= 0) goto bad;
        /* Embedded NULs must not shorten the header or form. */
        if (memchr(request + used, 0, (size_t)n)) goto bad;
        used += (size_t)n;
        request[used] = 0;
        if (!header_end) {
            header_end = strstr(request, "\r\n\r\n");
            if (header_end) {
                char *line;
                int content_length_seen = 0;
                header_size = (size_t)(header_end + 4 - request);
                line = strstr(request, "\r\n");
                if (!line) goto bad;
                line += 2;
                while (line < header_end) {
                    char *end = strstr(line, "\r\n");
                    size_t length;
                    if (!end || end > header_end) goto bad;
                    length = (size_t)(end - line);
                    if (length >= 15 && !strncasecmp(line, "Content-Length:", 15)) {
                        char *p = line + 15;
                        unsigned value = 0;
                        if (content_length_seen++) goto bad;
                        while (p < end && (*p == ' ' || *p == '\t')) ++p;
                        if (p == end) goto bad;
                        for (; p < end; ++p) {
                            if (*p < '0' || *p > '9' || value > 819U) goto bad;
                            value = value * 10U + (unsigned)(*p - '0');
                        }
                        body_size = value;
                    }
                    if (length >= 18 && !strncasecmp(line, "Transfer-Encoding:", 18)) goto bad;
                    line = end + 2;
                }
                if (header_size + body_size >= sizeof(request)) goto bad;
            }
        }
        if (header_end && used >= header_size + body_size) break;
        if (used == sizeof(request) - 1) goto bad;
    }
    if (!header_end || used < header_size + body_size) goto bad;
    target = strchr(request, ' ');
    if (!target) goto bad;
    *target++ = 0;
    space = strchr(target, ' ');
    if (!space || space > header_end) goto bad;
    *space = 0;
    if (!strcmp(request, "GET") && !strcmp(target, "/")) {
        http_reply(fd, 200, portal_html);
        return;
    }
    if (!strcmp(request, "POST") && !strcmp(target, "/save")) {
        form = request + header_size;
        form_size = body_size;
    } else if (!strcmp(request, "GET") && !strncmp(target, "/save?", 6)) {
        form = target + 6;
        form_size = strlen(form);
    } else goto bad;
    if (sl_config_parse_form(form, form_size, &next)) goto bad;
    if (sl_config_save(&next)) {
        http_reply(fd, 400, "<!doctype html><meta charset=utf-8><p>保存失败，请重试。设备将保留配网模式。</p>");
        return;
    }
    http_reply(fd, 200, "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
               "<h2>配置已保存</h2><p>设备即将重启，请将手机重新连接到日常使用的 Wi-Fi。</p>");
    g_sl.reboot_pending = 1;
    return;
bad:
    http_reply(fd, 400, "<!doctype html><meta charset=utf-8><p>请求无效，请检查所有字段、密码长度和服务器端口后重试。</p>");
}

void sl_provision(void)
{
    HotspotConfig ap;
    struct netif *netif;
    ip4_addr_t ip, mask, gateway;
    char address[16] = "192.168.5.1";
    int server, reuse = 1;
    struct sockaddr_in local;
    memset(&ap, 0, sizeof(ap));
    Disconnect();
    if (sta_netif) netifapi_dhcp_stop(sta_netif);
    sta_netif = NULL;
    DisableWifi();
    DisableHotspot();
    memcpy(ap.ssid, SL_AP_SSID, sizeof(SL_AP_SSID));
    memcpy(ap.preSharedKey, "12345678", 9);
    ap.securityType = WIFI_SEC_TYPE_PSK;
    ap.band = HOTSPOT_BAND_TYPE_2G;
    ap.channelNum = 6;
    g_ap_active = 0;
    RegisterWifiEvent(&g_ap_events);
    if (SetHotspotConfig(&ap) != WIFI_SUCCESS || EnableHotspot() != WIFI_SUCCESS) {
        printf("SoftAP initialization failed, retrying\n");
        UnRegisterWifiEvent(&g_ap_events);
        return;
    }
    {
        uint32_t ap_wait = sl_millis();
        while (!g_ap_active && (uint32_t)(sl_millis() - ap_wait) < 5000U) {
            sl_sleep(100);
        }
    }
    sl_sleep(200);
    netif = netifapi_netif_find("ap0");
    if (!netif) { printf("SoftAP ap0 interface missing\n"); DisableHotspot(); UnRegisterWifiEvent(&g_ap_events); return; }
    IP4_ADDR(&ip, 192, 168, 5, 1);
    IP4_ADDR(&mask, 255, 255, 255, 0);
    gateway = ip;
    if (netifapi_netif_set_addr(netif, &ip, &mask, &gateway) != ERR_OK) {
        printf("SoftAP address setup failed\n");
        DisableHotspot();
        UnRegisterWifiEvent(&g_ap_events);
        return;
    }
    ip4addr_ntoa_r(&ip, address, sizeof(address));
    /* Hi3861 lwIP requires dhcps_stop before dhcps_start after updating ap0 IP. */
    netifapi_dhcps_stop(netif);
    if (netifapi_dhcps_start(netif, NULL, 0) != ERR_OK) {
        printf("SoftAP DHCP server failed\n");
        DisableHotspot();
        UnRegisterWifiEvent(&g_ap_events);
        return;
    }
    osMutexAcquire(g_sl.mutex, osWaitForever);
    g_sl.wifi_up = g_sl.mqtt_up = 0;
    sl_board_set_portal(address);
    osMutexRelease(g_sl.mutex);
    printf("SmartLab provisioning SSID=%s URL=http://%s/\n", SL_AP_SSID, address);
    server = socket(AF_INET, SOCK_STREAM, 0);
    if (server < 0) goto stop_ap;
    setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
    memset(&local, 0, sizeof(local));
    local.sin_family = AF_INET;
    local.sin_port = htons(80);
    local.sin_addr.s_addr = INADDR_ANY;
    if (bind(server, (struct sockaddr *)&local, sizeof(local)) || listen(server, 2)) {
        printf("Provisioning HTTP listen failed\n");
        closesocket(server);
        goto stop_ap;
    }
    while (!g_sl.reboot_pending) {
        struct timeval wait = {1, 0};
        fd_set readfds;
        int client;
        FD_ZERO(&readfds);
        FD_SET(server, &readfds);
        if (select(server + 1, &readfds, NULL, NULL, &wait) <= 0) continue;
        client = accept(server, NULL, NULL);
        if (client < 0) continue;
        http_client(client);
        shutdown(client, SHUT_RDWR);
        closesocket(client);
    }
    closesocket(server);
    /* The hardware task owns the delayed reboot after the response is sent. */
    for (;;) sl_sleep(1000);
stop_ap:
    netifapi_dhcps_stop(netif);
    DisableHotspot();
    UnRegisterWifiEvent(&g_ap_events);
}
