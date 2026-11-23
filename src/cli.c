#include "planner.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
    if (argc < 3 || argc > 4 || (!strcmp(argv[2], "state") ? argc != 3 : argc != 4)) {
        fprintf(stderr, "Usage: planner DATABASE state\n       planner DATABASE OP 'JSON'\n"
                        "OP: goal.save | group.save | action.save | action.complete | action.log | "
                        "condition.save | dependency.save | dependency.remove\n");
        return 2;
    }
    Planner p;
    if (!planner_open(&p, argv[1])) {
        fprintf(stderr, "%s\n", p.error);
        planner_close(&p);
        return 1;
    }
    cJSON *input = argc == 4 ? planner_parse(argv[3]) : NULL;
    cJSON *output = !strcmp(argv[2], "state") ? planner_snapshot(&p)
                    : input                   ? planner_command(&p, argv[2], input)
                                              : NULL;
    int ok = output != NULL;
    if (output) {
        char *text = cJSON_Print(output);
        if (text) {
            puts(text);
            free(text);
        } else {
            ok = 0;
        }
    } else {
        fprintf(stderr, "%s\n", p.error[0] ? p.error : "无效 JSON");
    }
    cJSON_Delete(input);
    cJSON_Delete(output);
    planner_close(&p);
    return ok ? 0 : 1;
}
