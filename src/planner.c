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
static int open_database(Planner *p, const char *path, int flags) {
    memset(p, 0, sizeof(*p));
    if (sqlite3_open_v2(path, &p->db, flags, NULL) != SQLITE_OK) {
        planner_close(p);
        return fail(p, 500, "无法打开数据库，请检查目录与写入权限");
    }
    sqlite3_busy_timeout(p->db, 5000);
    sqlite3_stmt *s = prepare(p, "PRAGMA user_version");
    if (!s)
        return 0;
    int version = sqlite3_step(s) == SQLITE_ROW ? sqlite3_column_int(s, 0) : -1;
    sqlite3_finalize(s);
    if (version == 5)
        return exec_sql(p, "PRAGMA foreign_keys=ON");
    if (version < 0 || version > 5)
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
        "CREATE TABLE IF NOT EXISTS action_targets("
        "action_id INTEGER PRIMARY KEY REFERENCES actions(id),"
        "target_amount INTEGER NOT NULL CHECK(target_amount>0),unit TEXT NOT NULL DEFAULT '');"
        "CREATE TABLE IF NOT EXISTS progress_entries("
        "id INTEGER PRIMARY KEY,action_id INTEGER NOT NULL REFERENCES action_targets(action_id),"
        "date TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),request_key TEXT,"
        "UNIQUE(action_id,request_key));"
        "CREATE VIEW IF NOT EXISTS action_progress AS "
        "SELECT a.id,a.title,a.month,a.group_id,t.target_amount,COALESCE(t.unit,'') AS unit,"
        "COALESCE(e.total_amount,0) AS total_amount,"
        "CASE WHEN t.action_id IS NULL THEN a.done ELSE "
        "COALESCE(e.total_amount,0)>=t.target_amount "
        "END AS done FROM actions a LEFT JOIN action_targets t ON t.action_id=a.id "
        "LEFT JOIN (SELECT action_id,SUM(amount) AS total_amount FROM progress_entries "
        "GROUP BY action_id) e ON e.action_id=a.id;"
        "CREATE TABLE IF NOT EXISTS group_settings("
        "group_id INTEGER PRIMARY KEY REFERENCES groups(id),parent_id INTEGER REFERENCES "
        "groups(id),"
        "weight_percent REAL NOT NULL DEFAULT 100 CHECK(weight_percent>0 AND weight_percent<=100));"
        "CREATE INDEX IF NOT EXISTS group_parents ON group_settings(parent_id);"
        "CREATE TABLE IF NOT EXISTS group_goals(group_id INTEGER NOT NULL REFERENCES groups(id),"
        "goal_id INTEGER NOT NULL REFERENCES goals(id),PRIMARY KEY(group_id,goal_id));"
        "CREATE INDEX IF NOT EXISTS group_goals_goal ON group_goals(goal_id);"
        "CREATE VIEW IF NOT EXISTS group_tree AS WITH RECURSIVE descendants(ancestor,child,depth) "
        "AS ("
        "SELECT id,id,0 FROM groups UNION ALL SELECT d.ancestor,s.group_id,d.depth+1 FROM "
        "descendants d "
        "JOIN group_settings s ON s.parent_id=d.child) SELECT ancestor,child,depth FROM "
        "descendants;"
        "CREATE VIEW IF NOT EXISTS group_totals AS SELECT t.ancestor AS group_id,COUNT(a.id) AS "
        "total,COALESCE(SUM(a.done),0) AS completed FROM group_tree t LEFT JOIN action_progress a "
        "ON a.group_id=t.child GROUP BY t.ancestor;"
        // Each goal takes its weight from the nearest linked ancestor of an action's group.
        "CREATE VIEW IF NOT EXISTS goal_owners AS SELECT child,goal_id,owner_id FROM "
        "(SELECT t.child,l.goal_id,l.group_id AS owner_id,ROW_NUMBER() OVER "
        "(PARTITION BY t.child,l.goal_id ORDER BY t.depth) AS priority FROM group_goals l "
        "JOIN group_tree t ON t.ancestor=l.group_id) WHERE priority=1;"
        "CREATE TABLE IF NOT EXISTS dependencies("
        "id INTEGER PRIMARY KEY,source TEXT NOT NULL,target TEXT NOT NULL,"
        "CHECK(source<>target),UNIQUE(source,target));"
        // Each group starts before, and finishes after, every one of its members.
        // A dependency on a group enters its start. A dependency from it leaves its finish.
        "CREATE VIEW IF NOT EXISTS workflow_order AS "
        "SELECT source,CASE WHEN target GLOB 'group-*' THEN target||'-start' ELSE target END "
        "AS target FROM dependencies UNION ALL "
        "SELECT 'group-'||id||'-start','group-'||id FROM groups UNION ALL "
        "SELECT 'group-'||parent_id||'-start','group-'||group_id||'-start' "
        "FROM group_settings WHERE parent_id IS NOT NULL UNION ALL "
        "SELECT 'group-'||group_id,'group-'||parent_id FROM group_settings "
        "WHERE parent_id IS NOT NULL UNION ALL "
        "SELECT 'group-'||group_id||'-start','action-'||id FROM actions "
        "WHERE group_id IS NOT NULL UNION ALL "
        "SELECT 'action-'||id,'group-'||group_id FROM actions WHERE group_id IS NOT NULL;"
        "CREATE TABLE IF NOT EXISTS creation_requests("
        "request_key TEXT PRIMARY KEY NOT NULL,operation TEXT NOT NULL,"
        "payload TEXT NOT NULL,record_id INTEGER NOT NULL);"
        "PRAGMA user_version=5; COMMIT;");
}
int planner_open(Planner *p, const char *path) {
    return open_database(p, path, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
}
int planner_open_existing(Planner *p, const char *path) {
    return open_database(p, path, SQLITE_OPEN_READWRITE);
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
static int bind_named_text(sqlite3_stmt *s, const char *name, const char *value) {
    return sqlite3_bind_text(s, sqlite3_bind_parameter_index(s, name), value, -1,
                             SQLITE_TRANSIENT) == SQLITE_OK;
}
static int bind_named_int(sqlite3_stmt *s, const char *name, int value) {
    return sqlite3_bind_int(s, sqlite3_bind_parameter_index(s, name), value) == SQLITE_OK;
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
static int set_links(Planner *p, int id, const cJSON *ids, int for_group) {
    sqlite3_stmt *s = prepare(p, for_group ? "DELETE FROM group_goals WHERE group_id=?"
                                           : "DELETE FROM links WHERE action_id=?");
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, id);
    if (!finish(p, s))
        return 0;
    const cJSON *v;
    cJSON_ArrayForEach(v, ids) {
        s = prepare(p, for_group ? "INSERT OR IGNORE INTO group_goals(group_id,goal_id) VALUES(?,?)"
                                 : "INSERT OR IGNORE INTO links(action_id,goal_id) VALUES(?,?)");
        if (!s)
            return 0;
        sqlite3_bind_int(s, 1, id);
        sqlite3_bind_int(s, 2, v->valueint);
        if (!finish(p, s))
            return 0;
    }
    return 1;
}
static int save_target(Planner *p, int action_id, const cJSON *o) {
    const cJSON *target = item(o, "targetAmount");
    if (!target && !item(o, "unit"))
        return 1;
    const char *unit = string_field(p, o, "unit", 64, 0);
    if (!unit)
        return 0;
    sqlite3_stmt *s;
    if (cJSON_IsNull(target)) {
        if (*unit)
            return fail(p, 400, "普通行动不需要计量单位");
        // The foreign key preserves existing entries when a client changes the action type.
        s = prepare(p, "DELETE FROM action_targets WHERE action_id=?");
    } else if (!target) {
        s = prepare(p, "UPDATE action_targets SET unit=?2 WHERE action_id=?1");
    } else {
        if (!whole(target, 1, INT_MAX))
            return fail(p, 400, "累计目标值须为正整数");
        s = prepare(p, "INSERT INTO action_targets(action_id,unit,target_amount) VALUES(?1,"
                       "COALESCE(?2,''),?3) ON CONFLICT(action_id) DO UPDATE SET "
                       "unit=COALESCE(?2,unit),target_amount=excluded.target_amount");
    }
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, action_id);
    if (!cJSON_IsNull(target))
        bind_string(s, 2, item(o, "unit") ? unit : NULL);
    if (cJSON_IsNumber(target))
        sqlite3_bind_int(s, 3, target->valueint);
    if (!finish(p, s))
        return 0;
    if (!target && !sqlite3_changes(p->db))
        return fail(p, 400, "设置单位需要先填写累计目标");
    return 1;
}
static int save_group_settings(Planner *p, int group_id, const cJSON *o) {
    const cJSON *parent = item(o, "parentId");
    const cJSON *weight = item(o, "weightPercent");
    int parent_id = 0;
    if (!optional_id(p, o, "parentId", &parent_id))
        return 0;
    if (weight && (!cJSON_IsNumber(weight) || !isfinite(weight->valuedouble) ||
                   weight->valuedouble <= 0 || weight->valuedouble > 100))
        return fail(p, 400, "任务组权重须大于 0 且不超过 100%");
    if (parent_id) {
        if (!exists(p, "groups", parent_id))
            return 0;
        sqlite3_stmt *check = prepare(p, "SELECT EXISTS(SELECT 1 FROM group_tree "
                                         "WHERE ancestor=? AND child=?)");
        if (!check)
            return 0;
        sqlite3_bind_int(check, 1, group_id);
        sqlite3_bind_int(check, 2, parent_id);
        int rc = sqlite3_step(check);
        int cyclic = sqlite3_column_int(check, 0);
        sqlite3_finalize(check);
        if (rc != SQLITE_ROW)
            return sql_error(p);
        if (cyclic)
            return fail(p, 400, "父任务组不能是自己或自己的子任务组");
    }
    sqlite3_stmt *s = prepare(
        p, "INSERT INTO group_settings(group_id,parent_id,weight_percent) "
           "VALUES(?1,?2,COALESCE(?3,100)) "
           "ON CONFLICT(group_id) DO UPDATE SET parent_id=CASE WHEN ?4 THEN ?2 ELSE parent_id END,"
           "weight_percent=COALESCE(?3,weight_percent)");
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, group_id);
    bind_id(s, 2, parent_id);
    if (weight)
        sqlite3_bind_double(s, 3, weight->valuedouble);
    sqlite3_bind_int(s, 4, parent != NULL);
    if (!finish(p, s))
        return 0;
    const cJSON *ids = item(o, "goalIds");
    return !ids || set_links(p, group_id, ids, 1);
}
static int valid_date(const char *date) {
    if (strlen(date) != 10 || date[7] != '-' || !isdigit((unsigned char)date[8]) ||
        !isdigit((unsigned char)date[9]))
        return 0;
    char month[8];
    memcpy(month, date, 7);
    month[7] = '\0';
    if (!valid_month(month))
        return 0;
    int y = atoi(date), m = atoi(date + 5), d = atoi(date + 8);
    const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    int leap_day = m == 2 && y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    return d >= 1 && d <= days[m - 1] + leap_day;
}
static int log_progress(Planner *p, const cJSON *o, int id, int *saved_id) {
    const cJSON *action = item(o, "actionId"), *amount = item(o, "amount");
    if (!whole(action, 1, INT_MAX) || !whole(amount, 1, INT_MAX))
        return fail(p, 400, "进度记录须提供行动 ID 和正整数增量");
    const char *date = string_field(p, o, "date", 10, 1);
    if (!date || !valid_date(date))
        return fail(p, 400, "记录日期须为有效日期 YYYY-MM-DD");
    if (!exists(p, "actions", action->valueint))
        return 0;
    const char *key = NULL;
    if (item(o, "requestKey")) {
        key = string_field(p, o, "requestKey", 128, 1);
        if (!key || id)
            return fail(p, 400, "请求标识仅适用于新增记录，须为非空短文本");
        sqlite3_stmt *prior = prepare(p, "SELECT id,amount=?3 AND date=?4 FROM progress_entries "
                                         "WHERE action_id=?1 AND request_key=?2");
        if (!prior)
            return 0;
        sqlite3_bind_int(prior, 1, action->valueint);
        bind_string(prior, 2, key);
        sqlite3_bind_int(prior, 3, amount->valueint);
        bind_string(prior, 4, date);
        int rc = sqlite3_step(prior);
        if (rc == SQLITE_ROW) {
            *saved_id = sqlite3_column_int(prior, 0);
            int matches = sqlite3_column_int(prior, 1);
            sqlite3_finalize(prior);
            return matches || fail(p, 409, "这笔记录已保存，日期或增量不同，请刷新后修改原记录");
        }
        sqlite3_finalize(prior);
        if (rc != SQLITE_DONE)
            return sql_error(p);
    }
    sqlite3_stmt *s =
        prepare(p, id ? "UPDATE progress_entries SET date=?2,amount=?3 WHERE action_id=?1 AND id=?4"
                      : "INSERT INTO progress_entries(action_id,date,amount,request_key) "
                        "VALUES(?1,?2,?3,?4)");
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, action->valueint);
    bind_string(s, 2, date);
    sqlite3_bind_int(s, 3, amount->valueint);
    if (id)
        sqlite3_bind_int(s, 4, id);
    else
        bind_string(s, 4, key);
    if (!finish(p, s))
        return 0;
    if (!sqlite3_changes(p->db))
        return fail(p, 404, "该行动下没有这条进度记录");
    *saved_id = id ? id : (int)sqlite3_last_insert_rowid(p->db);
    return 1;
}
// Node keys match the stable diagram identifiers, including goals shown as preparation goals.
static const char *dependency_endpoint(Planner *p, const cJSON *input, const char *field) {
    const char *key = string_field(p, input, field, 32, 1);
    if (!key)
        return NULL;
    const char *prefixes[] = {"group-", "action-", "goal-", "condition-"};
    const char *tables[] = {"groups", "actions", "goals", "conditions"};
    for (size_t i = 0; i < sizeof(prefixes) / sizeof(prefixes[0]); i++) {
        size_t length = strlen(prefixes[i]);
        if (strncmp(key, prefixes[i], length) != 0)
            continue;
        const char *digits = key + length;
        if (*digits < '1' || *digits > '9')
            break;
        char *end;
        long id = strtol(digits, &end, 10);
        if (*end || id > INT_MAX)
            break;
        return exists(p, tables[i], (int)id) ? key : NULL;
    }
    fail(p, 400, "无效的图示节点");
    return NULL;
}
static int valid_workflow_order(Planner *p, int new_edge) {
    // Only the new edge can introduce a cycle, unless a group or action was moved.
    sqlite3_stmt *s = prepare(
        p, "WITH RECURSIVE reachable(origin,node) AS ("
           "SELECT source,CASE WHEN target GLOB 'group-*' THEN target||'-start' ELSE target END "
           "FROM dependencies WHERE ?1=0 OR id=?1 UNION "
           "SELECT r.origin,w.target FROM reachable r JOIN workflow_order w ON w.source=r.node) "
           "SELECT 1 FROM reachable WHERE origin=node LIMIT 1");
    if (!s)
        return 0;
    sqlite3_bind_int(s, 1, new_edge);
    int rc = sqlite3_step(s);
    sqlite3_finalize(s);
    if (rc == SQLITE_ROW)
        return fail(p, 400, "这项修改会形成循环前置关系");
    return rc == SQLITE_DONE || sql_error(p);
}
static int change_dependency(Planner *p, const cJSON *input, int removing, int *saved_id) {
    const char *source = dependency_endpoint(p, input, "from");
    if (!source)
        return 0;
    const char *target = dependency_endpoint(p, input, "to");
    if (!target)
        return 0;
    if (!strcmp(source, target))
        return fail(p, 400, "不能连接节点自身");
    sqlite3_stmt *s =
        prepare(p, removing ? "DELETE FROM dependencies WHERE source=? AND target=? RETURNING id"
                            : "INSERT INTO dependencies(source,target) VALUES(?,?) "
                              "ON CONFLICT(source,target) DO NOTHING RETURNING id");
    if (!s)
        return 0;
    bind_string(s, 1, source);
    bind_string(s, 2, target);
    int rc = sqlite3_step(s);
    if (rc != SQLITE_ROW) {
        sqlite3_finalize(s);
        if (rc != SQLITE_DONE)
            return sql_error(p);
        return removing ? fail(p, 404, "连线不存在") : fail(p, 409, "这条连线已经存在");
    }
    *saved_id = sqlite3_column_int(s, 0);
    return finish(p, s) && (removing || valid_workflow_order(p, *saved_id));
}
static int save(Planner *p, const char *op, const cJSON *o, int *saved_id) {
    if (!strcmp(op, "dependency.save") || !strcmp(op, "dependency.remove"))
        return change_dependency(p, o, !strcmp(op, "dependency.remove"), saved_id);
    int id = 0, group = 0, goal = 0, prep = 0;
    if (!optional_id(p, o, "id", &id))
        return 0;
    if (!strcmp(op, "action.log"))
        return log_progress(p, o, id, saved_id);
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
        sqlite3_stmt *s = prepare(p, "UPDATE actions SET done=? WHERE id=? AND NOT EXISTS "
                                     "(SELECT 1 FROM action_targets WHERE action_id=actions.id)");
        if (!s)
            return 0;
        sqlite3_bind_int(s, 1, cJSON_IsTrue(item(o, "done")));
        sqlite3_bind_int(s, 2, id);
        *saved_id = id;
        return finish(p, s) &&
               (sqlite3_changes(p->db) || fail(p, 400, "累计行动根据记录自动判断是否达标"));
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
        s = prepare(p, id ? "UPDATE goals SET title=:title,purpose=:purpose,month=:month,"
                            "expected_minutes=:expected_minutes WHERE id=:id"
                          : "INSERT INTO goals(title,purpose,month,expected_minutes) "
                            "VALUES(:title,:purpose,:month,:expected_minutes)");
        if (!s)
            return 0;
        if (!bind_named_text(s, ":title", title) || !bind_named_text(s, ":purpose", purpose) ||
            !bind_named_text(s, ":month", month) ||
            !bind_named_int(s, ":expected_minutes", minutes ? minutes->valueint : 0) ||
            (id && !bind_named_int(s, ":id", id))) {
            sql_error(p);
            sqlite3_finalize(s);
            return 0;
        }
    } else if (is_group) {
        const cJSON *count = item(o, "count");
        if ((!id && !whole(count, 0, 500)) || (id && count))
            return fail(p, 400, "新任务组可创建 0 至 500 项行动；编辑时不可批量创建行动");
        if (ids && !valid_links(p, ids))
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
        return save_target(p, id, o) && set_links(p, id, ids, 0) &&
               (!item(o, "id") || valid_workflow_order(p, 0));
    int group_settings =
        is_group && (item(o, "parentId") || item(o, "weightPercent") || (item(o, "id") && ids));
    if (group_settings && !save_group_settings(p, id, o))
        return 0;
    if (is_group && item(o, "id") && item(o, "parentId") && !valid_workflow_order(p, 0))
        return 0;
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
            if (!finish(p, s) ||
                (!group_settings && !set_links(p, (int)sqlite3_last_insert_rowid(p->db), ids, 0)))
                return 0;
        }
    }
    return 1;
}
static int fields_valid(const cJSON *o, const char *op) {
    const char *allowed =
        strcmp(op, "goal.save") == 0 ? "|id|title|purpose|month|expectedMinutes|requestKey|"
        : strcmp(op, "group.save") == 0
            ? "|id|title|month|count|goalIds|parentId|weightPercent|requestKey|"
        : strcmp(op, "action.save") == 0
            ? "|id|title|month|groupId|goalIds|targetAmount|unit|requestKey|"
        : strcmp(op, "action.log") == 0      ? "|id|actionId|date|amount|requestKey|"
        : strcmp(op, "action.complete") == 0 ? "|id|done|"
        : (!strcmp(op, "dependency.save") || !strcmp(op, "dependency.remove")) ? "|from|to|"
        : strcmp(op, "condition.save") == 0
            ? "|id|title|month|goalId|preparationGoalId|status|result|requestKey|"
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
// Check and store the receipt in the same write transaction as the new record.
static int save_creation(Planner *p, const char *op, const cJSON *input, const char *key, int *id) {
    sqlite3_stmt *prior = prepare(p, "SELECT operation,payload,record_id FROM creation_requests "
                                     "WHERE request_key=?");
    if (!prior)
        return 0;
    bind_string(prior, 1, key);
    int rc = sqlite3_step(prior);
    if (rc == SQLITE_ROW) {
        const char *operation = (const char *)sqlite3_column_text(prior, 0);
        cJSON *payload = planner_parse((const char *)sqlite3_column_text(prior, 1));
        *id = sqlite3_column_int(prior, 2);
        int matches = operation && !strcmp(op, operation) && cJSON_Compare(input, payload, 1);
        sqlite3_finalize(prior);
        cJSON_Delete(payload);
        return matches || fail(p, 409, "此新建请求已保存，请关闭表单并刷新后编辑。");
    }
    sqlite3_finalize(prior);
    if (rc != SQLITE_DONE)
        return sql_error(p);
    if (!save(p, op, input, id))
        return 0;

    sqlite3_stmt *receipt = prepare(p, "INSERT INTO creation_requests "
                                       "(request_key,operation,payload,record_id) VALUES(?,?,?,?)");
    if (!receipt)
        return 0;
    char *payload = cJSON_PrintUnformatted(input);
    if (!payload) {
        sqlite3_finalize(receipt);
        return fail(p, 500, "内存不足");
    }
    bind_string(receipt, 1, key);
    bind_string(receipt, 2, op);
    bind_string(receipt, 3, payload);
    cJSON_free(payload);
    sqlite3_bind_int(receipt, 4, *id);
    return finish(p, receipt);
}
cJSON *planner_command(Planner *p, const char *op, const cJSON *input) {
    p->error[0] = '\0';
    p->status = 200;
    if (!cJSON_IsObject(input) || !fields_valid(input, op)) {
        fail(p, 400, "请求须为对象，不可包含未知字段或重复字段");
        return NULL;
    }
    const char *key = NULL;
    if (strcmp(op, "action.log") && item(input, "requestKey")) {
        key = string_field(p, input, "requestKey", 128, 1);
        const cJSON *id = item(input, "id");
        if (!key || (id && !cJSON_IsNull(id))) {
            fail(p, 400, "请求标识仅适用于新增记录，须为非空短文本");
            return NULL;
        }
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
    int saved = key ? save_creation(p, op, input, key, &id) : save(p, op, input, &id);
    if (!saved || !exec_sql(p, "COMMIT")) {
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
            case SQLITE_FLOAT:
                cJSON_AddNumberToObject(row, key, sqlite3_column_double(s, i));
                break;
            default:
                if (!strcmp(key, "goalIds"))
                    cJSON_AddItemToObject(row, key,
                                          planner_parse((const char *)sqlite3_column_text(s, i)));
                else
                    cJSON_AddStringToObject(row, key, (const char *)sqlite3_column_text(s, i));
            }
        }
        if (item(row, "total") && !item(row, "percent")) {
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
    const char *keys[] = {"goals",      "groups",  "actions",     "links",
                          "conditions", "entries", "dependencies"};
    const char *queries[] = {
        "WITH owned AS (SELECT a.id AS action_id,o.goal_id,o.owner_id,a.done FROM goal_owners o "
        "JOIN action_progress a ON a.group_id=o.child),"
        "outside_groups AS (SELECT * FROM links EXCEPT SELECT action_id,goal_id FROM owned),"
        "direct AS (SELECT l.goal_id,COUNT(*) AS total,SUM(a.done) AS completed FROM "
        "outside_groups l "
        "JOIN action_progress a ON a.id=l.action_id GROUP BY l.goal_id),"
        "buckets AS (SELECT l.goal_id,s.weight_percent AS weight,COUNT(o.action_id) AS total,"
        "COALESCE(SUM(o.done),0) AS completed FROM group_goals l JOIN group_settings s ON "
        "s.group_id=l.group_id LEFT JOIN owned o ON o.goal_id=l.goal_id AND o.owner_id=l.group_id "
        "GROUP BY l.goal_id,l.group_id),"
        "weighted AS (SELECT goal_id,SUM(total) AS total,SUM(completed) AS completed,"
        "SUM(weight) AS allocated,SUM(COALESCE(weight*completed/NULLIF(total,0),0)) AS earned "
        "FROM buckets GROUP BY goal_id) "
        "SELECT g.id,g.title,g.purpose,g.month,g.expected_minutes AS expectedMinutes,"
        "COALESCE(d.total,0)+COALESCE(w.total,0) AS total,"
        "COALESCE(d.completed,0)+COALESCE(w.completed,0) AS completed,"
        "CASE WHEN w.goal_id IS NULL THEN 100.0*d.completed/d.total ELSE "
        "100.0*w.earned/MAX(100.0,w.allocated)+"
        "COALESCE(MAX(0.0,100.0-w.allocated)*d.completed/d.total,0) END AS percent "
        "FROM goals g LEFT JOIN direct d ON d.goal_id=g.id LEFT JOIN weighted w ON w.goal_id=g.id "
        "ORDER BY g.month,g.id",
        "SELECT g.*,s.parent_id AS parentId,COALESCE(s.weight_percent,100) AS weightPercent,"
        "(SELECT json_group_array(goal_id) FROM (SELECT goal_id FROM group_goals l "
        "WHERE l.group_id=g.id ORDER BY goal_id)) AS goalIds,t.total,t.completed FROM groups g "
        "LEFT JOIN group_settings s ON s.group_id=g.id JOIN group_totals t ON t.group_id=g.id "
        "ORDER BY g.month,g.id",
        "SELECT a.id,a.title,a.month,a.group_id AS groupId,a.done,COALESCE(a.month,g.month) AS "
        "scheduledMonth,a.target_amount AS targetAmount,a.unit,a.total_amount AS totalAmount "
        "FROM action_progress a LEFT JOIN groups g ON g.id=a.group_id ORDER BY a.id",
        "SELECT action_id AS actionId,goal_id AS goalId FROM links ORDER BY action_id,goal_id",
        "SELECT id,title,month,goal_id AS goalId,status,result,preparation_goal_id AS "
        "preparationGoalId "
        "FROM conditions ORDER BY month,id",
        "SELECT id,action_id AS actionId,date,amount FROM progress_entries ORDER BY date,id",
        "SELECT source AS [from],target AS [to] FROM dependencies ORDER BY id"};
    cJSON *root = cJSON_CreateObject();
    for (size_t i = 0; i < sizeof(keys) / sizeof(keys[0]); i++) {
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
