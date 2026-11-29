#define _POSIX_C_SOURCE 200809L
#include "planner.h"
#include "../vendor/civetweb/civetweb.h"
#include <errno.h>
#include <limits.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;
static volatile sig_atomic_t stopped;
typedef struct {
    char *database;
    int port;
    const char *python;
    const char *storage_helper;
    const char *settings;
    pthread_mutex_t picker_lock;
    pthread_rwlock_t database_lock;
    char storage_revision[33];
} Server;
static void update_storage_revision(Server *server) {
    unsigned char nonce[16];
    sqlite3_randomness(sizeof(nonce), nonce);
    for (size_t i = 0; i < sizeof(nonce); i++)
        snprintf(server->storage_revision + 2 * i, 3, "%02x", (unsigned)nonce[i]);
}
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
static cJSON *storage_helper(const Server *server, const char *operation, const char *source,
                             const char *folder) {
    int output[2];
    if (pipe(output) != 0)
        return NULL;
    posix_spawn_file_actions_t actions;
    int status = posix_spawn_file_actions_init(&actions);
    pid_t child;
    if (!status) {
        char *args[] = {(char *)server->python, (char *)server->storage_helper,
                        (char *)operation,      (char *)source,
                        (char *)folder,         NULL};
        status = posix_spawn_file_actions_adddup2(&actions, output[1], STDOUT_FILENO) ||
                 posix_spawn_file_actions_addclose(&actions, output[0]) ||
                 posix_spawn_file_actions_addclose(&actions, output[1]) ||
                 posix_spawn(&child, server->python, &actions, NULL, args, environ);
        posix_spawn_file_actions_destroy(&actions);
    }
    close(output[1]);
    if (status) {
        close(output[0]);
        return NULL;
    }
    char body[8192];
    FILE *stream = fdopen(output[0], "r");
    int received = stream && fgets(body, sizeof(body), stream) != NULL;
    if (stream)
        fclose(stream);
    else
        close(output[0]);
    pid_t finished;
    do {
        finished = waitpid(child, &status, 0);
    } while (finished < 0 && errno == EINTR);
    return received && finished == child && WIFEXITED(status) && WEXITSTATUS(status) == 0
               ? planner_parse(body)
               : NULL;
}
static int remember_folder(const char *settings, const char *database) {
    char target[PATH_MAX], pending[PATH_MAX];
    const char *separator = strrchr(database, '/');
    if (database[0] != '/' || !separator ||
        snprintf(target, sizeof(target), "%s/database-folder", settings) >= (int)sizeof(target) ||
        snprintf(pending, sizeof(pending), "%s/.selection-XXXXXX", settings) >=
            (int)sizeof(pending))
        return 0;
    int file = mkstemp(pending);
    if (file < 0)
        return 0;
    ssize_t length = separator == database ? 1 : separator - database;
    int complete = write(file, database, (size_t)length) == length;
    int closed = close(file) == 0;
    if (complete && closed && rename(pending, target) == 0)
        return 1;
    unlink(pending);
    return 0;
}
static int choose_storage(struct mg_connection *conn, Server *server) {
    if (pthread_mutex_trylock(&server->picker_lock) != 0)
        return error_reply(conn, 409, "数据库选择窗口已经打开。");
    cJSON *picked = storage_helper(server, "pick", NULL, NULL);
    const cJSON *folder = cJSON_GetObjectItemCaseSensitive(picked, "path");
    cJSON *prepared = NULL;
    const char *error = "无法打开文件夹选择窗口。";
    int status;
    if (cJSON_IsString(folder)) {
        pthread_rwlock_wrlock(&server->database_lock);
        prepared = storage_helper(server, "prepare", server->database, folder->valuestring);
        const cJSON *path = cJSON_GetObjectItemCaseSensitive(prepared, "path");
        char *database = cJSON_IsString(path) ? strdup(path->valuestring) : NULL;
        Planner candidate;
        cJSON *snapshot = NULL;
        if (database) {
            if (planner_open_existing(&candidate, database) &&
                sqlite3_db_readonly(candidate.db, "main") == 0)
                snapshot = planner_snapshot(&candidate);
            planner_close(&candidate);
        }
        error = "无法切换数据库，请检查文件夹及数据库。";
        if (snapshot) {
            error = "无法保存数据库位置。";
            if (remember_folder(server->settings, database)) {
                free(server->database);
                server->database = database;
                database = NULL;
                update_storage_revision(server);
                error = NULL;
            }
        }
        cJSON_Delete(snapshot);
        if (error && cJSON_IsString(path) &&
            cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(prepared, "created")))
            unlink(path->valuestring);
        free(database);
        pthread_rwlock_unlock(&server->database_lock);
        status = error ? error_reply(conn, 500, error) : reply(conn, 200, prepared);
    } else {
        status = cJSON_IsNull(folder) ? reply(conn, 200, picked) : error_reply(conn, 500, error);
    }
    cJSON_Delete(prepared);
    cJSON_Delete(picked);
    pthread_mutex_unlock(&server->picker_lock);
    return status;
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
    int read_storage = !strcmp(info->local_uri, "/api/storage");
    int command = !strcmp(info->local_uri, "/api/command");
    if (!read_state && !read_storage && !command)
        return error_reply(conn, 404, "接口不存在");
    if (strcmp(info->request_method, command ? "POST" : "GET"))
        return error_reply(conn, 405, "请求方法不支持");
    if (read_storage) {
        cJSON *storage = cJSON_CreateObject();
        pthread_rwlock_rdlock(&server->database_lock);
        cJSON_AddStringToObject(storage, "path", server->database);
        pthread_rwlock_unlock(&server->database_lock);
        cJSON_AddBoolToObject(storage, "configurable", server->settings != NULL);
        int status = reply(conn, 200, storage);
        cJSON_Delete(storage);
        return status;
    }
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
        if (!strcmp(op, "storage.choose")) {
            int empty = cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(input, "data")) == 0;
            cJSON_Delete(input);
            if (!origin)
                return error_reply(conn, 403, "只允许本机页面访问");
            if (!empty)
                return error_reply(conn, 400, "需要 op 和 data 的 JSON 对象");
            if (!server->settings)
                return error_reply(conn, 409, "请通过常规启动方式打开程序后更改数据库位置。");
            return choose_storage(conn, server);
        }
    }
    pthread_rwlock_rdlock(&server->database_lock);
    const char *revision = mg_get_header(conn, "X-Planner-Storage-Revision");
    if (command && server->settings && (!revision || strcmp(revision, server->storage_revision))) {
        pthread_rwlock_unlock(&server->database_lock);
        cJSON_Delete(input);
        return error_reply(conn, 409, "数据库已更换，请刷新页面后重试。");
    }
    Planner p;
    if (!planner_open_existing(&p, server->database)) {
        planner_close(&p);
        pthread_rwlock_unlock(&server->database_lock);
        cJSON_Delete(input);
        return error_reply(conn, 500, p.error);
    }
    cJSON *output = read_state
                        ? planner_snapshot(&p)
                        : planner_command(&p, op, cJSON_GetObjectItemCaseSensitive(input, "data"));
    if (output && read_state && server->settings &&
        !cJSON_AddStringToObject(output, "storageRevision", server->storage_revision)) {
        cJSON_Delete(output);
        output = NULL;
    }
    planner_close(&p);
    pthread_rwlock_unlock(&server->database_lock);
    int status =
        output ? reply(conn, 200, output)
               : error_reply(conn, p.status ? p.status : 500, p.error[0] ? p.error : "内存不足");
    cJSON_Delete(output);
    cJSON_Delete(input);
    return status;
}
int main(int argc, char **argv) {
    if (argc != 4 && argc != 7) {
        fprintf(stderr,
                "Usage: server DATABASE PORT UI_DIRECTORY [PYTHON STORAGE_HELPER SETTINGS]\n");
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
    Server server = {.database = strdup(argv[1]),
                     .port = (int)port,
                     .python = argc == 7 ? argv[4] : NULL,
                     .storage_helper = argc == 7 ? argv[5] : NULL,
                     .settings = argc == 7 ? argv[6] : NULL,
                     .picker_lock = PTHREAD_MUTEX_INITIALIZER,
                     .database_lock = PTHREAD_RWLOCK_INITIALIZER};
    if (!server.database)
        return 1;
    update_storage_revision(&server);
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
        free(server.database);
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
    pthread_rwlock_destroy(&server.database_lock);
    pthread_mutex_destroy(&server.picker_lock);
    free(server.database);
    return 0;
}
