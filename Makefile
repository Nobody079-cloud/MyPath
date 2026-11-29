CC = clang
CPPFLAGS = -Isrc -Ivendor/civetweb -Ivendor/cjson
CFLAGS = -std=c17 -Wall -Wextra -Werror -g
LDLIBS = -lsqlite3 -lpthread -lm
CORE = src/planner.c build/cjson.o
HTTP_FLAGS = -DNO_SSL -DNO_CGI -DNO_CACHING -DUSE_SERVER_STATS=0

.PHONY: all test test-core test-api test-ui check format build-ui run data-folder review
all: build/planner build/server
build:
	mkdir -p build
build/cjson.o: vendor/cjson/cJSON.c vendor/cjson/cJSON.h | build
	$(CC) $(CPPFLAGS) $(CFLAGS) -Wno-deprecated-declarations -c $< -o $@
build/cjson-sanitize.o: vendor/cjson/cJSON.c vendor/cjson/cJSON.h | build
	$(CC) $(CPPFLAGS) $(CFLAGS) -Wno-deprecated-declarations -fsanitize=address,undefined -c $< -o $@
build/planner: src/cli.c $(CORE) src/planner.h | build
	$(CC) $(CPPFLAGS) $(CFLAGS) src/cli.c $(CORE) $(LDLIBS) -o $@
build/civetweb.o: vendor/civetweb/civetweb.c vendor/civetweb/civetweb.h $(wildcard vendor/civetweb/*.inl) | build
	$(CC) $(CPPFLAGS) -std=c17 -w -g $(HTTP_FLAGS) -c $< -o $@
build/server: src/server.c $(CORE) src/planner.h build/civetweb.o
	$(CC) $(CPPFLAGS) $(CFLAGS) src/server.c $(CORE) build/civetweb.o $(LDLIBS) -o $@
build/test_core: tests/test_core.c src/planner.c src/planner.h build/cjson-sanitize.o | build
	$(CC) $(CPPFLAGS) $(CFLAGS) -fsanitize=address,undefined -fno-omit-frame-pointer tests/test_core.c src/planner.c build/cjson-sanitize.o $(LDLIBS) -o $@
test-core: build/test_core
	./build/test_core
test-api: all
	python3 tests/test_api.py
	python3 tests/test_storage.py
	python3 tests/test_storage_api.py
test-ui: all build-ui
	cd frontend && npm run test:e2e
check:
	cd frontend && npm run check
	python3 tests/test_docs.py
	python3 tests/test_review.py
format:
	cd frontend && npm run format
build-ui:
	cd frontend && npm run build
test: test-core test-api check test-ui
run: all build-ui
	python3 scripts/storage.py run
data-folder:
	python3 scripts/storage.py choose

review:
	@test -f scripts/review.py || { echo '审核未完成：此副本缺少本机审核脚本 scripts/review.py。' >&2; exit 1; }
	@python3 scripts/review.py
