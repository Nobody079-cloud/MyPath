#ifndef PLANNER_H
#define PLANNER_H

#include <sqlite3.h>
#include "../vendor/cjson/cJSON.h"

typedef struct {
    sqlite3 *db;
    char error[256];
    int status;
} Planner;

/* Each caller owns a connection. Returned JSON is owned by the caller. */
int planner_open(Planner *planner, const char *path);
int planner_open_existing(Planner *planner, const char *path);
void planner_close(Planner *planner);
cJSON *planner_snapshot(Planner *planner);
/* op: goal.save, group.save, action.save, action.complete, action.log, condition.save,
 * dependency.save, dependency.remove.
 * Missing id creates; a supplied id updates. An optional requestKey on a creation makes
 * retries of that request return its original id. Mutations are atomic. */
cJSON *planner_command(Planner *planner, const char *op, const cJSON *input);
cJSON *planner_parse(const char *text);

#endif
