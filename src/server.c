#include "planner.h"
#include "../vendor/civetweb/civetweb.h"
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

static volatile sig_atomic_t stopped;
typedef struct {
    const char *database;
    int port;
} Server;
static void stop_signal(int signal_number) {
    (void)signal_number;
    stopped = 1;
}
static int reply(struct mg_connection *conn, int status, cJSON *json) {
    char *body = cJSON_PrintUnformatted(json);
    if (!body) {
        mg_send_http_error(conn, 500, "%s", "Out of memory");
        return 500;
    }
    mg_printf(conn,
              "HTTP/1.1 %d %s\r\nContent-Type: application/json; charset=utf-8\r\n"
              "Content-Length: %zu\r\nCache-Control: no-store\r\n"
              "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n%s",
              status, mg_get_response_code_text(conn, status), strlen(body), body);
    free(body);
    return status;
}
static int error_reply(struct mg_connection *conn, int status, const char *message) {
    cJSON *json = cJSON_CreateObject();
    cJSON_AddStringToObject(json, "error", message);
    int result = reply(conn, status, json);
    cJSON_Delete(json);
    return result;
}
static int allowed_host(const char *value, int port, int origin) {
    if (!value)
        return !origin;
    char local[80], loopback[80];
    snprintf(local, sizeof(local), "%slocalhost:%d", origin ? "http://" : "", port);
    snprintf(loopback, sizeof(loopback), "%s127.0.0.1:%d", origin ? "http://" : "", port);
    return !strcmp(value, local) || !strcmp(value, loopback);
}
static int api(struct mg_connection *conn, void *data) {
    Server *server = data;
    const struct mg_request_info *info = mg_get_request_info(conn);
    const char *host = mg_get_header(conn, "Host");
    const char *origin = mg_get_header(conn, "Origin");
    if (!host || !allowed_host(host, server->port, 0) ||
        (origin && !allowed_host(origin, server->port, 1) && !allowed_host(origin, 5173, 1)))
        return error_reply(conn, 403, "只允许本机页面访问");
    int read_state = !strcmp(info->local_uri, "/api/state");
    int command = !strcmp(info->local_uri, "/api/command");
    if (!read_state && !command)
        return error_reply(conn, 404, "接口不存在");
    if (strcmp(info->request_method, read_state ? "GET" : "POST"))
        return error_reply(conn, 405, "请求方法不支持");
    cJSON *input = NULL;
    const char *op = NULL;
    if (command) {
        const char *type = mg_get_header(conn, "Content-Type");
        if (!type ||
            (strcmp(type, "application/json") && strcmp(type, "application/json; charset=utf-8")))
            return error_reply(conn, 415, "请使用 application/json");
        if (info->content_length <= 0 || info->content_length > 65536)
            return error_reply(conn, 413, "请求体须为 1 至 65536 字节");
        size_t length = (size_t)info->content_length;
        char *body = calloc(length + 1, 1);
        if (!body)
            return error_reply(conn, 500, "内存不足");
        size_t received = 0;
        while (received < length) {
            int n = mg_read(conn, body + received, length - received);
            if (n <= 0)
                break;
            received += (size_t)n;
        }
        input = received == length && !memchr(body, '\0', length) ? planner_parse(body) : NULL;
        free(body);
        cJSON *operation = cJSON_GetObjectItemCaseSensitive(input, "op");
        if (!cJSON_IsObject(input) || cJSON_GetArraySize(input) != 2 ||
            !cJSON_IsString(operation) ||
            !cJSON_IsObject(cJSON_GetObjectItemCaseSensitive(input, "data"))) {
            cJSON_Delete(input);
            return error_reply(conn, 400, "需要 op 和 data 的 JSON 对象");
        }
        op = operation->valuestring;
    }
    Planner p;
    if (!planner_open(&p, server->database)) {
        cJSON_Delete(input);
        int status = error_reply(conn, 500, p.error);
        planner_close(&p);
        return status;
    }
    cJSON *output = read_state
                        ? planner_snapshot(&p)
                        : planner_command(&p, op, cJSON_GetObjectItemCaseSensitive(input, "data"));
    int status = output ? reply(conn, 200, output) : error_reply(conn, p.status, p.error);
    cJSON_Delete(output);
    cJSON_Delete(input);
    planner_close(&p);
    return status;
}
int main(int argc, char **argv) {
    if (argc != 4) {
        fprintf(stderr, "Usage: server DATABASE PORT UI_DIRECTORY\n");
        return 2;
    }
    char *end = NULL;
    long port = strtol(argv[2], &end, 10);
    struct stat root;
    if (!*argv[2] || *end || port < 1024 || port > 65535 || stat(argv[3], &root) != 0 ||
        !S_ISDIR(root.st_mode)) {
        fprintf(stderr, "无效端口或 UI 目录；请先构建界面\n");
        return 2;
    }
    Planner p;
    if (!planner_open(&p, argv[1])) {
        fprintf(stderr, "%s\n", p.error);
        planner_close(&p);
        return 1;
    }
    planner_close(&p);
    Server server = {argv[1], (int)port};
    char listening[64];
    snprintf(listening, sizeof(listening), "127.0.0.1:%ld", port);
    const char *options[] = {"listening_ports",
                             listening,
                             "document_root",
                             argv[3],
                             "num_threads",
                             "4",
                             "enable_directory_listing",
                             "no",
                             "access_control_allow_origin",
                             "",
                             "request_timeout_ms",
                             "5000",
                             "additional_header",
                             "X-Content-Type-Options: nosniff",
                             NULL};
    mg_init_library(0);
    struct mg_context *ctx = mg_start(NULL, NULL, options);
    if (!ctx) {
        fprintf(stderr, "无法启动服务，请检查端口是否被占用\n");
        mg_exit_library();
        return 1;
    }
    mg_set_request_handler(ctx, "/api", api, &server);
    signal(SIGINT, stop_signal);
    signal(SIGTERM, stop_signal);
    printf("学生规划工具：http://127.0.0.1:%ld\n数据库：%s\nCtrl-C 停止。\n", port, argv[1]);
    fflush(stdout);
    while (!stopped) {
        struct timespec pause = {0, 100000000};
        nanosleep(&pause, NULL);
    }
    mg_stop(ctx);
    mg_exit_library();
    return 0;
}
