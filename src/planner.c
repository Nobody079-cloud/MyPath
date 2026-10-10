#include "planner.h"
#include <ctype.h>
#include <limits.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int fail(Planner *p, int status, const char *message) {
    p->status = status;
    snprintf(p->error, sizeof(p->error), "%s", message);
    return 0;
}
static int sql_error(Planner *p) {
    int code = sqlite3_errcode(p->db);
    return fail(p, code == SQLITE_CONSTRAINT ? 400 : 500,
                code == SQLITE_CONSTRAINT ? "关联对象不存在或数据违反约束" : "数据库操作失败");
}
static int exec_sql(Planner *p, const char *sql) {
    if (sqlite3_exec(p->db, sql, NULL, NULL, NULL) != SQLITE_OK)
        return sql_error(p);
    return 1;
}
static sqlite3_stmt *prepare(Planner *p, const char *sql) {
    sqlite3_stmt *s = NULL;
    if (sqlite3_prepare_v2(p->db, sql, -1, &s, NULL) != SQLITE_OK)
        sql_error(p);
    return s;
}
static int finish(Planner *p, sqlite3_stmt *s) {
    int ok = sqlite3_step(s) == SQLITE_DONE;
    if (!ok)
        sql_error(p);
    sqlite3_finalize(s);
    return ok;
}
int planner_open(Planner *p, const char *path) {
    memset(p, 0, sizeof(*p));
    if (sqlite3_open(path, &p->db) != SQLITE_OK) {
        planner_close(p);
        return fail(p, 500, "无法打开数据库，请检查目录与写入权限");
    }
    sqlite3_busy_timeout(p->db, 5000);
    sqlite3_stmt *s = prepare(p, "PRAGMA user_version");
    if (!s)
        return 0;
    int version = sqlite3_step(s) == SQLITE_ROW ? sqlite3_column_int(s, 0) : -1;
    sqlite3_finalize(s);
    if (version != 0 && version != 1)
        return fail(p, 500, "数据库版本不受支持，请使用匹配的程序");
    return exec_sql(
        p,
        "PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;"
        "CREATE TABLE IF NOT EXISTS goals("
        "id INTEGER PRIMARY KEY,title TEXT NOT NULL,purpose TEXT NOT NULL DEFAULT '',"
        "month TEXT NOT NULL,expected_minutes INTEGER NOT NULL DEFAULT 0 "
        "CHECK(expected_minutes>=0));"
        "CREATE TABLE IF NOT EXISTS groups("
        "id INTEGER PRIMARY KEY,title TEXT NOT NULL,month TEXT NOT NULL);"
        "CREATE TABLE IF NOT EXISTS actions("
        "id INTEGER PRIMARY KEY,title TEXT NOT NULL,month TEXT,"
        "group_id INTEGER REFERENCES groups(id),done INTEGER NOT NULL DEFAULT 0 CHECK(done "
        "IN(0,1)));"
        "CREATE TABLE IF NOT EXISTS links("
        "action_id INTEGER NOT NULL REFERENCES actions(id),"
        "goal_id INTEGER NOT NULL REFERENCES goals(id),PRIMARY KEY(action_id,goal_id));"
        "CREATE TABLE IF NOT EXISTS conditions("
        "id INTEGER PRIMARY KEY,goal_id INTEGER NOT NULL REFERENCES goals(id),title TEXT NOT NULL,"
        "month TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('waiting','met','unmet')),"
        "result TEXT NOT NULL DEFAULT '',preparation_goal_id INTEGER REFERENCES goals(id));"
        "CREATE INDEX IF NOT EXISTS links_goal ON links(goal_id);"
        "CREATE INDEX IF NOT EXISTS actions_group ON actions(group_id);"
        "PRAGMA user_version=1; COMMIT;");
}
void planner_close(Planner *p) {
    if (p->db)
        sqlite3_close(p->db);
    p->db = NULL;
}
static int whole(const cJSON *v, int min, int max) {
    return cJSON_IsNumber(v) && isfinite(v->valuedouble) && v->valuedouble >= min &&
           v->valuedouble <= max && floor(v->valuedouble) == v->valuedouble;
}
static int valid_month(const char *s) {
    if (!s || strlen(s) != 7 || s[4] != '-')
        return 0;
    for (int i = 0; i < 7; i++)
        if (i != 4 && !isdigit((unsigned char)s[i]))
            return 0;
    int y = atoi(s), m = atoi(s + 5);
    return y >= 1900 && m >= 1 && m <= 12;
}
static const cJSON *item(const cJSON *o, const char *name) {
    return cJSON_GetObjectItemCaseSensitive(o, name);
}
static const char *string_field(Planner *p, const cJSON *o, const char *name, size_t max,
                                int required) {
    const cJSON *v = item(o, name);
    if (!v && !required)
        return "";
    if (!cJSON_IsString(v) || strlen(v->valuestring) > max) {
        fail(p, 400, "文本字段缺失、类型错误或长度超限");
        return NULL;
    }
    if (required) {
        const unsigned char *s = (const unsigned char *)v->valuestring;
        while (*s && isspace(*s))
            s++;
        if (!*s) {
            fail(p, 400, "名称不能为空");
            return NULL;
        }
    }
    return v->valuestring;
}
static int optional_id(Planner *p, const cJSON *o, const char *name, int *out) {
    const cJSON *v = item(o, name);
    *out = 0;
    if (!v || cJSON_IsNull(v))
        return 1;
    if (!whole(v, 1, INT_MAX))
        return fail(p, 400, "ID 必须为正整数");
    *out = v->valueint;
    return 1;
}
static int exists(Planner *p, const char *table, int id) {
    char sql[128];
    snprintf(sql, sizeof(sql), "SELECT 1 FROM %s WHERE id=?", table);
    sqlite3_stmt *s = prepare(p, sql);
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, id);
    int ok = sqlite3_step(s) == SQLITE_ROW;
    sqlite3_finalize(s);
    return ok || fail(p, 404, "要修改或关联的记录不存在");
}
static void bind_string(sqlite3_stmt *s, int index, const char *value) {
    if (value)
        sqlite3_bind_text(s, index, value, -1, SQLITE_TRANSIENT);
    else
        sqlite3_bind_null(s, index);
}
static void bind_id(sqlite3_stmt *s, int index, int value) {
    if (value)
        sqlite3_bind_int(s, index, value);
    else
        sqlite3_bind_null(s, index);
}
static int valid_links(Planner *p, const cJSON *ids) {
    if (!cJSON_IsArray(ids) || cJSON_GetArraySize(ids) > 500)
        return fail(p, 400, "goalIds 必须是最多 500 项的数组");
    const cJSON *v;
    cJSON_ArrayForEach(v, ids) {
        if (!whole(v, 1, INT_MAX))
            return fail(p, 400, "关联目标 ID 必须为正整数");
        if (!exists(p, "goals", v->valueint))
            return 0;
    }
    return 1;
}
static int set_links(Planner *p, int id, const cJSON *ids) {
    sqlite3_stmt *s = prepare(p, "DELETE FROM links WHERE action_id=?");
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, id);
    if (!finish(p, s))
        return 0;
    const cJSON *v;
    cJSON_ArrayForEach(v, ids) {
        s = prepare(p, "INSERT OR IGNORE INTO links(action_id,goal_id) VALUES(?,?)");
        if (!s)
            return 0;
        sqlite3_bind_int(s, 1, id);
        sqlite3_bind_int(s, 2, v->valueint);
        if (!finish(p, s))
            return 0;
    }
    return 1;
}
static int save(Planner *p, const char *op, const cJSON *o, int *saved_id) {
    int id = 0, group = 0, goal = 0, prep = 0;
    if (!optional_id(p, o, "id", &id))
        return 0;
    int is_goal = strcmp(op, "goal.save") == 0;
    int is_group = strcmp(op, "group.save") == 0;
    int is_action = strcmp(op, "action.save") == 0;
    int is_condition = strcmp(op, "condition.save") == 0;
    int is_complete = strcmp(op, "action.complete") == 0;
    if (!is_goal && !is_group && !is_action && !is_condition && !is_complete)
        return fail(p, 404, "未知操作");
    const char *table = is_goal        ? "goals"
                        : is_group     ? "groups"
                        : is_condition ? "conditions"
                                       : "actions";
    if (id && !exists(p, table, id))
        return 0;
    if (is_complete) {
        if (!id || !cJSON_IsBool(item(o, "done")))
            return fail(p, 400, "完成操作需要 id 和布尔值 done");
        sqlite3_stmt *s = prepare(p, "UPDATE actions SET done=? WHERE id=?");
        if (!s)
            return 0;
        sqlite3_bind_int(s, 1, cJSON_IsTrue(item(o, "done")));
        sqlite3_bind_int(s, 2, id);
        *saved_id = id;
        return finish(p, s);
    }
    const char *title = string_field(p, o, "title", is_group ? 480 : 512, 1);
    if (!title)
        return 0;
    const cJSON *mv = item(o, "month");
    const char *month = cJSON_IsString(mv) ? mv->valuestring : NULL;
    if ((!is_action || (mv && !cJSON_IsNull(mv))) && !valid_month(month))
        return fail(p, 400, "月份格式应为 YYYY-MM，范围为 1900-01 至 9999-12");
    sqlite3_stmt *s = NULL;
    const cJSON *ids = item(o, "goalIds");
    if (is_goal) {
        const char *purpose = string_field(p, o, "purpose", 4000, 0);
        const cJSON *minutes = item(o, "expectedMinutes");
        if (!purpose)
            return 0;
        if (minutes && !whole(minutes, 0, 10000000))
            return fail(p, 400, "预计分钟数必须为非负整数且不超过 10000000");
        s = prepare(p,
                    id ? "UPDATE goals SET title=?,purpose=?,month=?,expected_minutes=? WHERE id=?"
                       : "INSERT INTO goals(title,purpose,month,expected_minutes) VALUES(?,?,?,?)");
        if (!s)
            return 0;
        bind_string(s, 1, title);
        bind_string(s, 2, purpose);
        bind_string(s, 3, month);
        sqlite3_bind_int(s, 4, minutes ? minutes->valueint : 0);
        if (id)
            sqlite3_bind_int(s, 5, id);
    } else if (is_group) {
        const cJSON *count = item(o, "count");
        if ((!id && !whole(count, 1, 500)) || (id && (count || ids)))
            return fail(p, 400, "新任务组须包含 1 至 500 项行动；编辑任务组只修改名称和月份");
        if (!id && !valid_links(p, ids))
            return 0;
        s = prepare(p, id ? "UPDATE groups SET title=?,month=? WHERE id=?"
                          : "INSERT INTO groups(title,month) VALUES(?,?)");
        if (!s)
            return 0;
        bind_string(s, 1, title);
        bind_string(s, 2, month);
        if (id)
            sqlite3_bind_int(s, 3, id);
    } else if (is_action) {
        if (!optional_id(p, o, "groupId", &group) || !valid_links(p, ids))
            return 0;
        if (group && !exists(p, "groups", group))
            return 0;
        if (!group && !month)
            return fail(p, 400, "独立行动需要安排月份");
        s = prepare(p, id ? "UPDATE actions SET title=?,month=?,group_id=? WHERE id=?"
                          : "INSERT INTO actions(title,month,group_id) VALUES(?,?,?)");
        if (!s)
            return 0;
        bind_string(s, 1, title);
        bind_string(s, 2, month);
        bind_id(s, 3, group);
        if (id)
            sqlite3_bind_int(s, 4, id);
    } else {
        if (!optional_id(p, o, "goalId", &goal) || !goal ||
            !optional_id(p, o, "preparationGoalId", &prep))
            return fail(p, 400, "条件须关联目标，准备目标 ID 可为空");
        if (!exists(p, "goals", goal) || (prep && !exists(p, "goals", prep)))
            return 0;
        const char *status = string_field(p, o, "status", 16, 1);
        const char *result = string_field(p, o, "result", 4000, 0);
        if (!status || !result)
            return 0;
        if (strcmp(status, "waiting") && strcmp(status, "met") && strcmp(status, "unmet"))
            return fail(p, 400, "条件状态必须是 waiting、met 或 unmet");
        s = prepare(
            p, id ? "UPDATE conditions SET "
                    "title=?,month=?,goal_id=?,status=?,result=?,preparation_goal_id=? WHERE id=?"
                  : "INSERT INTO conditions(title,month,goal_id,status,result,preparation_goal_id) "
                    "VALUES(?,?,?,?,?,?)");
        if (!s)
            return 0;
        bind_string(s, 1, title);
        bind_string(s, 2, month);
        sqlite3_bind_int(s, 3, goal);
        bind_string(s, 4, status);
        bind_string(s, 5, result);
        bind_id(s, 6, prep);
        if (id)
            sqlite3_bind_int(s, 7, id);
    }
    if (!finish(p, s))
        return 0;
    if (!id)
        id = (int)sqlite3_last_insert_rowid(p->db);
    *saved_id = id;
    if (is_action)
        return set_links(p, id, ids);
    if (is_group && item(o, "count")) {
        int count = item(o, "count")->valueint;
        for (int i = 1; i <= count; i++) {
            char name[560];
            snprintf(name, sizeof(name), "%s · %d", title, i);
            s = prepare(p, "INSERT INTO actions(title,group_id) VALUES(?,?)");
            if (!s)
                return 0;
            bind_string(s, 1, name);
            sqlite3_bind_int(s, 2, id);
            if (!finish(p, s) || !set_links(p, (int)sqlite3_last_insert_rowid(p->db), ids))
                return 0;
        }
    }
    return 1;
}
static int fields_valid(const cJSON *o, const char *op) {
    const char *allowed = strcmp(op, "goal.save") == 0 ? "|id|title|purpose|month|expectedMinutes|"
                          : strcmp(op, "group.save") == 0      ? "|id|title|month|count|goalIds|"
                          : strcmp(op, "action.save") == 0     ? "|id|title|month|groupId|goalIds|"
                          : strcmp(op, "action.complete") == 0 ? "|id|done|"
                          : strcmp(op, "condition.save") == 0
                              ? "|id|title|month|goalId|preparationGoalId|status|result|"
                              : "";
    const cJSON *v;
    cJSON_ArrayForEach(v, o) {
        char key[128];
        if (!v->string || strlen(v->string) > 100)
            return 0;
        snprintf(key, sizeof(key), "|%s|", v->string);
        if (!strstr(allowed, key))
            return 0;
        for (const cJSON *next = v->next; next; next = next->next)
            if (!strcmp(v->string, next->string))
                return 0;
    }
    return 1;
}
cJSON *planner_command(Planner *p, const char *op, const cJSON *input) {
    p->error[0] = '\0';
    p->status = 200;
    if (!cJSON_IsObject(input) || !fields_valid(input, op)) {
        fail(p, 400, "请求须为对象，不可包含未知字段或重复字段");
        return NULL;
    }
    cJSON *result = cJSON_CreateObject();
    cJSON *result_id = result ? cJSON_AddNumberToObject(result, "id", 0) : NULL;
    if (!result_id) {
        cJSON_Delete(result);
        fail(p, 500, "内存不足");
        return NULL;
    }
    if (!exec_sql(p, "BEGIN IMMEDIATE")) {
        cJSON_Delete(result);
        return NULL;
    }
    int id = 0;
    if (!save(p, op, input, &id) || !exec_sql(p, "COMMIT")) {
        sqlite3_exec(p->db, "ROLLBACK", NULL, NULL, NULL);
        cJSON_Delete(result);
        return NULL;
    }
    cJSON_SetNumberValue(result_id, id);
    return result;
}
static cJSON *query_rows(Planner *p, const char *sql) {
    sqlite3_stmt *s = prepare(p, sql);
    if (!s)
        return NULL;
    cJSON *rows = cJSON_CreateArray();
    int rc;
    while ((rc = sqlite3_step(s)) == SQLITE_ROW) {
        cJSON *row = cJSON_CreateObject();
        for (int i = 0; i < sqlite3_column_count(s); i++) {
            const char *key = sqlite3_column_name(s, i);
            switch (sqlite3_column_type(s, i)) {
            case SQLITE_NULL:
                cJSON_AddNullToObject(row, key);
                break;
            case SQLITE_INTEGER:
                if (!strcmp(key, "done"))
                    cJSON_AddBoolToObject(row, key, sqlite3_column_int(s, i));
                else
                    cJSON_AddNumberToObject(row, key, sqlite3_column_int64(s, i));
                break;
            default:
                cJSON_AddStringToObject(row, key, (const char *)sqlite3_column_text(s, i));
            }
        }
        if (item(row, "total")) {
            int total = item(row, "total")->valueint;
            int completed = item(row, "completed")->valueint;
            if (total)
                cJSON_AddNumberToObject(row, "percent", 100.0 * completed / total);
            else
                cJSON_AddNullToObject(row, "percent");
        }
        cJSON_AddItemToArray(rows, row);
    }
    sqlite3_finalize(s);
    if (rc != SQLITE_DONE) {
        cJSON_Delete(rows);
        sql_error(p);
        return NULL;
    }
    return rows;
}
cJSON *planner_snapshot(Planner *p) {
    p->error[0] = '\0';
    p->status = 200;
    if (!exec_sql(p, "BEGIN"))
        return NULL;
    const char *keys[] = {"goals", "groups", "actions", "links", "conditions"};
    const char *queries[] = {
        "SELECT g.id,g.title,g.purpose,g.month,g.expected_minutes AS expectedMinutes,COUNT(a.id) "
        "AS total,"
        "COALESCE(SUM(a.done),0) AS completed FROM goals g LEFT JOIN links l ON l.goal_id=g.id "
        "LEFT JOIN actions a ON a.id=l.action_id GROUP BY g.id ORDER BY g.month,g.id",
        "SELECT g.*,COUNT(a.id) AS total,COALESCE(SUM(a.done),0) AS completed FROM groups g "
        "LEFT JOIN actions a ON a.group_id=g.id GROUP BY g.id ORDER BY g.month,g.id",
        "SELECT a.id,a.title,a.month,a.group_id AS groupId,a.done,COALESCE(a.month,g.month) AS "
        "scheduledMonth "
        "FROM actions a LEFT JOIN groups g ON g.id=a.group_id ORDER BY a.id",
        "SELECT action_id AS actionId,goal_id AS goalId FROM links ORDER BY action_id,goal_id",
        "SELECT id,title,month,goal_id AS goalId,status,result,preparation_goal_id AS "
        "preparationGoalId "
        "FROM conditions ORDER BY month,id"};
    cJSON *root = cJSON_CreateObject();
    for (int i = 0; i < 5; i++) {
        cJSON *rows = query_rows(p, queries[i]);
        if (!rows) {
            cJSON_Delete(root);
            sqlite3_exec(p->db, "ROLLBACK", NULL, NULL, NULL);
            return NULL;
        }
        cJSON_AddItemToObject(root, keys[i], rows);
    }
    if (!exec_sql(p, "COMMIT")) {
        cJSON_Delete(root);
        return NULL;
    }
    return root;
}
cJSON *planner_parse(const char *text) {
    /* Embedded NUL escapes would silently truncate C strings in cJSON. */
    if (!text || strstr(text, "\\u0000"))
        return NULL;
    /* cJSON records parse errors in global storage. Serialize that operation. */
    static pthread_mutex_t parse_lock = PTHREAD_MUTEX_INITIALIZER;
    pthread_mutex_lock(&parse_lock);
    cJSON *result = cJSON_ParseWithOpts(text, NULL, 1);
    pthread_mutex_unlock(&parse_lock);
    return result;
}
