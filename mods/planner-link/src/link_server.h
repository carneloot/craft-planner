// The planner link: a loopback WebSocket server between the Craft Planner page and the
// planner_inventory Lua mod. Portable between Winsock (the game) and POSIX (the tests).
#pragma once

#include <filesystem>
#include <functional>
#include <string>
#include <vector>

namespace planner_link {

constexpr const char* VERSION = "0.1.0";
constexpr int DEFAULT_PORT = 43190;
constexpr const char* PLANNER_ORIGIN = "https://craft.carneloot.com";

struct Host {
    std::function<void(const std::string&)> log;
    /** Replaces the HUD list; an empty list removes it. */
    std::function<void(const std::vector<std::string>&)> hud;
    /** Changes one of planner_inventory's settings. */
    std::function<void(const char* key, const char* value)> setting;
};

struct Config {
    /** planner_inventory's export folder: the snapshot to push and the command to write. */
    std::filesystem::path export_dir;
    /** Exact origins allowed besides the planner's own, for development. */
    std::vector<std::string> extra_origins;
    int port = DEFAULT_PORT;
};

/** Runs the server on the calling thread until stop() or a failure to listen. */
void run(const Config& config, const Host& host);
void stop();

// Exposed for tests.
std::string accept_key(const std::string& client_key);
std::vector<std::string> split_origins(const std::string& text);

}  // namespace planner_link
