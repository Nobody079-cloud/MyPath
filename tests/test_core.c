#include "../src/planner.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int checks;
static void *deny_allocation(size_t size) {
    (void)size;
    return NULL;
}
#define CHECK(x)                                                                                   \
    do {                                                                                           \
        checks++;                                                                                  \
        if (!(x)) {                                                                                \
            fprintf(stderr, "Failed: %s at %d\n", #x, __LINE__);                                   \
            abort();                                                                               \
        }                                                                                          \
    } while (0)
static int command(Planner *p, const char *op, const char *text, int success) {
    cJSON *input = planner_parse(text);
    CHECK(input != NULL);
    cJSON *out = planner_command(p, op, input);
    if (success && !out)
        fprintf(stderr, "%s\n", p->error);
    CHECK((out != NULL) == success);
    int id = out ? cJSON_GetObjectItemCaseSensitive(out, "id")->valueint : 0;
    cJSON_Delete(input);
    cJSON_Delete(out);
    return id;
}
static const cJSON *row(const cJSON *s, const char *key, int i) {
    return cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(s, key), i);
}
static int number(const cJSON *o, const char *key) {
    return cJSON_GetObjectItemCaseSensitive(o, key)->valueint;
}
static void check_text(const cJSON *o, const char *key, const char *expected) {
    const char *actual = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(o, key));
    CHECK(actual && !strcmp(actual, expected));
}
static void check_goal(const cJSON *goal, int id, const char *title, const char *purpose,
                       const char *month, int minutes) {
    CHECK(number(goal, "id") == id);
    check_text(goal, "title", title);
    check_text(goal, "purpose", purpose);
    check_text(goal, "month", month);
    const cJSON *expected_minutes = cJSON_GetObjectItemCaseSensitive(goal, "expectedMinutes");
    CHECK(cJSON_IsNumber(expected_minutes) && expected_minutes->valueint == minutes);
}
static int count(Planner *p, const char *key) {
    cJSON *s = planner_snapshot(p);
    CHECK(s != NULL);
    int n = cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(s, key));
    cJSON_Delete(s);
    return n;
}
int main(void) {
    char path[] = "/tmp/planner-core-XXXXXX";
    int fd = mkstemp(path);
    CHECK(fd >= 0);
    close(fd);
    Planner p;
    CHECK(planner_open(&p, path));
    cJSON *oom_input = planner_parse("{\"title\":\"不应保存\",\"month\":\"2026-10\"}");
    CHECK(oom_input != NULL);
    cJSON_Hooks hooks = {deny_allocation, free};
    cJSON_InitHooks(&hooks);
    CHECK(planner_command(&p, "goal.save", oom_input) == NULL);
    CHECK(p.status == 500);
    cJSON_InitHooks(NULL);
    cJSON_Delete(oom_input);
    CHECK(count(&p, "goals") == 0);
    CHECK(command(&p, "goal.save",
                  "{\"title\":\"课程准备\",\"purpose\":\"学习\",\"month\":\"2026-10\","
                  "\"expectedMinutes\":60}",
                  1) == 1);
    command(&p, "goal.save", "{\"title\":\"未来选择\",\"month\":\"2027-01\"}", 1);
    cJSON *s = planner_snapshot(&p);
    check_goal(row(s, "goals", 0), 1, "课程准备", "学习", "2026-10", 60);
    check_goal(row(s, "goals", 1), 2, "未来选择", "", "2027-01", 0);
    CHECK(cJSON_IsNull(cJSON_GetObjectItemCaseSensitive(row(s, "goals", 0), "percent")));
    cJSON_Delete(s);
    command(&p, "group.save",
            "{\"title\":\"挑战题\",\"month\":\"2026-10\",\"count\":30,\"goalIds\":[1,1,2]}", 1);
    command(&p, "action.save", "{\"title\":\"模拟考试\",\"month\":\"2026-11\",\"goalIds\":[1]}", 1);
    command(
        &p, "condition.save",
        "{\"title\":\"等待 "
        "GPA\",\"month\":\"2027-01\",\"goalId\":2,\"preparationGoalId\":1,\"status\":\"waiting\"}",
        1);
    command(&p, "action.complete", "{\"id\":1,\"done\":true}", 1);
    command(&p, "action.complete", "{\"id\":1,\"done\":true}", 1);
    s = planner_snapshot(&p);
    CHECK(number(row(s, "goals", 0), "total") == 31);
    CHECK(number(row(s, "goals", 0), "completed") == 1);
    CHECK(number(row(s, "goals", 1), "total") == 30);
    CHECK(number(row(s, "goals", 1), "completed") == 1);
    CHECK(number(row(s, "groups", 0), "total") == 30);
    CHECK(number(row(s, "groups", 0), "completed") == 1);
    CHECK(cJSON_GetObjectItemCaseSensitive(row(s, "goals", 0), "percent")->valuedouble > 3.22);
    CHECK(cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(s, "links")) == 61);
    cJSON_Delete(s);
    command(&p, "action.complete", "{\"id\":1,\"done\":false}", 1);
    s = planner_snapshot(&p);
    CHECK(number(row(s, "goals", 0), "completed") == 0);
    CHECK(number(row(s, "goals", 1), "completed") == 0);
    cJSON_Delete(s);
    for (int i = 1; i <= 30; i++) {
        char json[100];
        snprintf(json, sizeof(json), "{\"id\":%d,\"done\":true}", i);
        command(&p, "action.complete", json, 1);
    }
    s = planner_snapshot(&p);
    CHECK(number(row(s, "groups", 0), "percent") == 100);
    CHECK(number(row(s, "goals", 1), "percent") == 100);
    CHECK(!strcmp(cJSON_GetObjectItemCaseSensitive(row(s, "conditions", 0), "status")->valuestring,
                  "waiting"));
    cJSON_Delete(s);
    command(&p, "goal.save",
            "{\"id\":1,\"title\":\"课程 "
            "O'Brien\",\"purpose\":\"新目的\",\"month\":\"2026-12\",\"expectedMinutes\":90}",
            1);
    // The title binds first. Limit the next text binding and check that the whole edit rolls back.
    int old_length_limit = sqlite3_limit(p.db, SQLITE_LIMIT_LENGTH, 64);
    command(&p, "goal.save",
            "{\"id\":1,\"title\":\"不应保存\",\"month\":\"2026-12\",\"purpose\":\""
            "0123456789012345678901234567890123456789012345678901234567890123456789\"}",
            0);
    CHECK(p.status == 500);
    sqlite3_limit(p.db, SQLITE_LIMIT_LENGTH, old_length_limit);
    CHECK(sqlite3_get_autocommit(p.db));
    s = planner_snapshot(&p);
    check_goal(row(s, "goals", 0), 1, "课程 O'Brien", "新目的", "2026-12", 90);
    check_goal(row(s, "goals", 1), 2, "未来选择", "", "2027-01", 0);
    cJSON_Delete(s);
    command(&p, "goal.save", "{\"id\":1,\"title\":\"课程\",\"month\":\"2026-12\"}", 1);
    s = planner_snapshot(&p);
    check_goal(row(s, "goals", 0), 1, "课程", "", "2026-12", 0);
    cJSON_Delete(s);
    command(&p, "group.save", "{\"id\":1,\"title\":\"新组名\",\"month\":\"2026-11\"}", 1);
    command(
        &p, "action.save",
        "{\"id\":1,\"title\":\"独立行动\",\"month\":\"2026-12\",\"groupId\":null,\"goalIds\":[2]}",
        1);
    command(&p, "condition.save",
            "{\"id\":1,\"title\":\"GPA "
            "已公布\",\"month\":\"2027-01\",\"goalId\":2,\"preparationGoalId\":1,\"status\":"
            "\"met\",\"result\":\"手动录入\"}",
            1);
    command(&p, "action.save",
            "{\"id\":2,\"title\":\"不应保存\",\"month\":\"2026-10\",\"goalIds\":[999]}", 0);
    command(&p, "group.save",
            "{\"title\":\"非法组\",\"month\":\"2026-10\",\"count\":30,\"goalIds\":[999]}", 0);
    CHECK(count(&p, "groups") == 1);
    CHECK(count(&p, "actions") == 31);
    command(&p, "action.complete", "{\"id\":999,\"done\":true}", 0);
    CHECK(p.status == 404);
    command(&p, "action.complete", "{\"id\":1,\"done\":1}", 0);
    command(&p, "goal.save", "{\"title\":\"x\",\"month\":\"2026-13\"}", 0);
    command(&p, "goal.save", "{\"title\":\"x\",\"month\":\"2026-01\",\"expectedMinutes\":-1}", 0);
    command(&p, "goal.save", "{\"title\":\"   \\n\",\"month\":\"2026-01\"}", 0);
    command(&p, "goal.save", "{\"title\":\"x\",\"title\":\"y\",\"month\":\"2026-01\"}", 0);
    command(&p, "goal.save", "{\"title\":\"x\",\"month\":\"2026-01\",\"unknown\":1}", 0);
    command(&p, "goal.save", "{\"id\":1.1,\"title\":\"x\",\"month\":\"2026-01\"}", 0);
    command(&p, "group.save",
            "{\"title\":\"x\",\"month\":\"2026-01\",\"count\":501,\"goalIds\":[]}", 0);
    command(&p, "condition.save",
            "{\"title\":\"x\",\"month\":\"2026-01\",\"goalId\":2,\"status\":\"auto\"}", 0);
    CHECK(planner_parse("{} trailing") == NULL);
    CHECK(planner_parse("{\"title\":\"a\\u0000b\"}") == NULL);
    CHECK(sqlite3_exec(p.db,
                       "CREATE TRIGGER deny_action BEFORE INSERT ON actions BEGIN SELECT "
                       "RAISE(ABORT,'test'); END",
                       NULL, NULL, NULL) == SQLITE_OK);
    command(&p, "group.save",
            "{\"title\":\"回滚组\",\"month\":\"2026-10\",\"count\":2,\"goalIds\":[1]}", 0);
    CHECK(count(&p, "groups") == 1);
    // Action 1 was moved out of group 1. Action 2 remains inside it.
    int edge_id = command(&p, "dependency.save", "{\"from\":\"action-1\",\"to\":\"group-1\"}", 1);
    command(&p, "dependency.save", "{\"from\":\"action-2\",\"to\":\"action-1\"}", 0);
    CHECK(count(&p, "dependencies") == 1);
    CHECK(command(&p, "dependency.remove", "{\"from\":\"action-1\",\"to\":\"group-1\"}", 1) ==
          edge_id);
    CHECK(count(&p, "dependencies") == 0);
    s = planner_snapshot(&p);
    char *before = cJSON_PrintUnformatted(s);
    cJSON_Delete(s);
    planner_close(&p);
    CHECK(planner_open(&p, path));
    s = planner_snapshot(&p);
    char *after = cJSON_PrintUnformatted(s);
    CHECK(!strcmp(before, after));
    free(before);
    free(after);
    cJSON_Delete(s);
    int goal_id =
        command(&p, "goal.save",
                "{\"title\":\"安全重试\",\"month\":\"2026-10\",\"requestKey\":\"new-goal\"}", 1);
    CHECK(command(&p, "goal.save",
                  "{\"requestKey\":\"new-goal\",\"month\":\"2026-10\",\"title\":\"安全重试\"}",
                  1) == goal_id);
    command(&p, "goal.save",
            "{\"title\":\"其他名称\",\"month\":\"2026-10\",\"requestKey\":\"new-goal\"}", 0);
    CHECK(p.status == 409);
    CHECK(count(&p, "goals") == 3);
    planner_close(&p);
    printf("Core: %d checks passed (ASan / UBSan); temporary DB: %s\n", checks, path);
    return 0;
}
