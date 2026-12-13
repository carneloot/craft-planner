// EMF entry point: starts the planner link next to the planner_inventory Lua mod.
#include <windows.h>

#include <cstddef>
#include <string>
#include <thread>

#include "../vendor/emf_api.h"
#include "link_server.h"

namespace {

const EmfApi* api = nullptr;
constexpr const char* MOD = "planner_link";
constexpr const char* INVENTORY_MOD = "planner_inventory";

std::string text_setting(const char* key) {
    char buf[260] = {};
    api->setting_text(MOD, key, buf, sizeof buf);
    return buf;
}

void show_hud(const std::vector<std::string>& lines) {
    const bool shown = api->setting_int(MOD, "show_hud", 1) != 0;
    const std::string place = text_setting("hud_place");
    const uint32_t where = place == "bottom right" ? EMF_HUD_BOTTOM_RIGHT
                           : place == "bottom left" ? EMF_HUD_BOTTOM_LEFT
                                                    : EMF_HUD_TOP_RIGHT;
    // Lines are listed by ID, so zero-padded IDs keep the plan's order.
    for (int i = 0; i < 8; ++i) {
        const std::string id = std::string(MOD) + ".line" + std::to_string(i);
        const bool has = shown && static_cast<size_t>(i) < lines.size();
        api->hud_set(id.c_str(), has ? lines[i].c_str() : "", where, 0);
    }
}

std::filesystem::path module_dir() {
    HMODULE self = nullptr;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                       reinterpret_cast<LPCWSTR>(&module_dir), &self);
    wchar_t path[MAX_PATH * 4];
    const DWORD n = GetModuleFileNameW(self, path, static_cast<DWORD>(std::size(path)));
    return std::filesystem::path(std::wstring(path, n)).parent_path();
}

}  // namespace

extern "C" __declspec(dllexport) bool emf_mod_load(const EmfApi* a) {
    // Needs HUD lines (v12) and settings (v13); every later field is unused.
    if (!a || a->version < 13 || a->size < offsetof(EmfApi, on_setting_changed)) return false;
    api = a;
    planner_link::Config config;
    // <game>\emf\mods\planner_link\ sits beside <game>\emf\mods\planner_inventory\.
    config.export_dir = module_dir().parent_path() / INVENTORY_MOD / "export";
    config.extra_origins = planner_link::split_origins(text_setting("extra_origins"));
    if (!std::filesystem::is_directory(config.export_dir)) {
        api->log(MOD, "Install the Craft Planner inventory export mod in emf\\mods\\%s first", INVENTORY_MOD);
        return false;
    }
    planner_link::Host host;
    host.log = [](const std::string& line) { api->log(MOD, "%s", line.c_str()); };
    host.hud = show_hud;
    host.setting = [](const char* mod, const char* key, const char* value) {
        if (!api->setting_set(mod, key, value))
            api->log(MOD, "Could not set %s.%s; check the mod's version", mod, key);
    };
    host.read = [](const char* mod, const char* key) { return api->setting_int(mod, key, planner_link::NO_SETTING); };
    // The game owns the process; the thread ends with it.
    std::thread([config, host] { planner_link::run(config, host); }).detach();
    return true;
}
