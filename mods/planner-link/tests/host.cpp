// Runs the link server natively for test_link.py, reporting what the game would see.
// Arguments: <export folder> <port> [extra origins]
#include <cstdio>
#include <cstdlib>
#include <map>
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
    // The game's settings, as EMF reads them back: planner_inventory 0.6.0 had no friend_backpacks.
    static std::map<std::string, int64_t> values = {
        {"planner_inventory.radius", 25}, {"planner_inventory.live_interval", 2},
        {"planner_link.show_hud", 1}, {"planner_link.hud_place", 0}};
    if (std::getenv("FRIEND_BACKPACKS")) values["planner_inventory.friend_backpacks"] = 0;
    host.setting = [](const char* mod, const char* key, const char* value) {
        std::printf("SET %s.%s=%s\n", mod, key, value), std::fflush(stdout);
        const std::string v = value, id = std::string(mod) + "." + key;
        if (!values.count(id)) return;
        values[id] = v == "true" ? 1 : v == "false" ? 0 : v == "top right" ? 0 : v == "bottom right" ? 1
                   : v == "bottom left" ? 2 : std::stoll(v);
    };
    host.read = [](const char* mod, const char* key) {
        const auto found = values.find(std::string(mod) + "." + key);
        return found == values.end() ? planner_link::NO_SETTING : found->second;
    };
    planner_link::run(config, host);
}
