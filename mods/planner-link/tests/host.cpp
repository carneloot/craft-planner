// Runs the link server natively for test_link.py, reporting what the game would see.
// Arguments: <export folder> <port> [extra origins]
#include <cstdio>
#include <string>

#include "../src/link_server.h"

int main(int argc, char** argv) {
    if (argc < 3) return 2;
    planner_link::Config config;
    config.export_dir = argv[1];
    config.port = std::stoi(argv[2]);
    config.extra_origins = planner_link::split_origins(argc > 3 ? argv[3] : "");
    planner_link::Host host;
    host.log = [](const std::string& line) { std::printf("LOG %s\n", line.c_str()), std::fflush(stdout); };
    host.hud = [](const std::vector<std::string>& lines) {
        std::string out = "HUD " + std::to_string(lines.size());
        for (auto& line : lines) out += "|" + line;
        std::printf("%s\n", out.c_str()), std::fflush(stdout);
    };
    host.setting = [](const char* key, const char* value) {
        std::printf("SET %s=%s\n", key, value), std::fflush(stdout);
    };
    planner_link::run(config, host);
}
