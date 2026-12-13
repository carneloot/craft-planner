#include "link_server.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <system_error>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
using socket_t = SOCKET;
static const socket_t NO_SOCKET = INVALID_SOCKET;
static void close_socket(socket_t s) { closesocket(s); }
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
using socket_t = int;
static const socket_t NO_SOCKET = -1;
static void close_socket(socket_t s) { close(s); }
#endif

namespace planner_link {
namespace {

constexpr size_t MAX_CLIENTS = 4;
constexpr size_t MAX_REQUEST = 8192;
constexpr size_t MAX_MESSAGE = 16384;
constexpr size_t MAX_SNAPSHOT = 5 * 1024 * 1024;
constexpr size_t MAX_HUD_LINES = 8;
constexpr size_t MAX_HUD_BYTES = 160;

std::atomic<bool> stopping{false};

/** The settings a page may read and change, by the name the page uses. Every other setting stays in EMF. */
struct Setting {
    const char* name;
    const char* mod;
    const char* key;
    int64_t min, max;                  // numbers; 0 and 1 for a bool
    std::vector<const char*> choices;  // a select's options, in the manifest's order
    bool flag;
};
const std::vector<Setting> SETTINGS = {
    {"radius", "planner_inventory", "radius", 1, 100, {}, false},
    {"liveInterval", "planner_inventory", "live_interval", 1, 60, {}, false},
    {"friendBackpacks", "planner_inventory", "friend_backpacks", 0, 1, {}, true},
    {"showHud", "planner_link", "show_hud", 0, 1, {}, true},
    {"hudPlace", "planner_link", "hud_place", 0, 2, {"top right", "bottom right", "bottom left"}, false},
};

// ---- SHA-1 and Base64, only for the handshake's Sec-WebSocket-Accept ----

std::string sha1(const std::string& input) {
    uint32_t h[5] = {0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0};
    std::string data = input;
    const uint64_t bits = static_cast<uint64_t>(input.size()) * 8;
    data += static_cast<char>(0x80);
    while (data.size() % 64 != 56) data += '\0';
    for (int i = 7; i >= 0; --i) data += static_cast<char>((bits >> (i * 8)) & 0xFF);
    auto rol = [](uint32_t v, int n) { return (v << n) | (v >> (32 - n)); };
    for (size_t chunk = 0; chunk < data.size(); chunk += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; ++i) {
            const auto* p = reinterpret_cast<const unsigned char*>(data.data() + chunk + i * 4);
            w[i] = (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) | (uint32_t(p[2]) << 8) | p[3];
        }
        for (int i = 16; i < 80; ++i) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
        for (int i = 0; i < 80; ++i) {
            uint32_t f, k;
            if (i < 20) f = (b & c) | (~b & d), k = 0x5A827999;
            else if (i < 40) f = b ^ c ^ d, k = 0x6ED9EBA1;
            else if (i < 60) f = (b & c) | (b & d) | (c & d), k = 0x8F1BBCDC;
            else f = b ^ c ^ d, k = 0xCA62C1D6;
            const uint32_t t = rol(a, 5) + f + e + k + w[i];
            e = d, d = c, c = rol(b, 30), b = a, a = t;
        }
        h[0] += a, h[1] += b, h[2] += c, h[3] += d, h[4] += e;
    }
    std::string out;
    for (uint32_t v : h)
        for (int i = 3; i >= 0; --i) out += static_cast<char>((v >> (i * 8)) & 0xFF);
    return out;
}

std::string base64(const std::string& bytes) {
    static const char* table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    size_t i = 0;
    for (; i + 2 < bytes.size(); i += 3) {
        const uint32_t n = (uint8_t(bytes[i]) << 16) | (uint8_t(bytes[i + 1]) << 8) | uint8_t(bytes[i + 2]);
        out += table[n >> 18], out += table[(n >> 12) & 63], out += table[(n >> 6) & 63], out += table[n & 63];
    }
    if (i + 1 == bytes.size()) {
        const uint32_t n = uint8_t(bytes[i]) << 16;
        out += table[n >> 18], out += table[(n >> 12) & 63], out += "==";
    } else if (i + 2 == bytes.size()) {
        const uint32_t n = (uint8_t(bytes[i]) << 16) | (uint8_t(bytes[i + 1]) << 8);
        out += table[n >> 18], out += table[(n >> 12) & 63], out += table[(n >> 6) & 63], out += '=';
    }
    return out;
}

std::string lower(std::string s) {
    for (auto& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

std::string trim(const std::string& s) {
    const auto b = s.find_first_not_of(" \t");
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(" \t") - b + 1);
}

std::string json_string(const std::string& s) {
    std::string out = "\"";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') out += '\\', out += static_cast<char>(c);
        else if (c < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof buf, "\\u%04x", c);
            out += buf;
        } else out += static_cast<char>(c);
    }
    return out + "\"";
}

// ---- Frames ----

std::string frame(uint8_t opcode, const std::string& payload) {
    std::string out;
    out += static_cast<char>(0x80 | opcode);
    const uint64_t n = payload.size();
    if (n < 126) out += static_cast<char>(n);
    else if (n <= 0xFFFF) {
        out += static_cast<char>(126);
        out += static_cast<char>(n >> 8), out += static_cast<char>(n & 0xFF);
    } else {
        out += static_cast<char>(127);
        for (int i = 7; i >= 0; --i) out += static_cast<char>((n >> (i * 8)) & 0xFF);
    }
    return out + payload;
}

struct Client {
    socket_t socket = NO_SOCKET;
    bool open = false;  // handshake done
    std::string buffer;
};

bool send_all(socket_t s, const std::string& data) {
    size_t sent = 0;
    while (sent < data.size()) {
        const int n = ::send(s, data.data() + sent, static_cast<int>(std::min<size_t>(data.size() - sent, 1 << 20)), 0);
        if (n <= 0) return false;
        sent += static_cast<size_t>(n);
    }
    return true;
}

void respond(socket_t s, const char* status) {
    send_all(s, std::string("HTTP/1.1 ") + status +
                    "\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
}

bool valid_key(const std::string& key) {
    if (key.size() != 24 || key.substr(22) != "==") return false;
    return std::all_of(key.begin(), key.begin() + 22, [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) || c == '+' || c == '/';
    });
}

// Keeps whole UTF-8 characters within the byte limit and drops control characters.
std::string hud_text(const std::string& line) {
    std::string out;
    for (size_t i = 0; i < line.size();) {
        const unsigned char c = static_cast<unsigned char>(line[i]);
        const size_t len = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 0;
        if (len == 0 || i + len > line.size()) break;  // invalid UTF-8 ends the line
        if (len == 1 && c < 0x20) { ++i; continue; }
        if (out.size() + len > MAX_HUD_BYTES) break;
        out.append(line, i, len);
        i += len;
    }
    return out;
}

bool altar_id(const std::string& id) {
    if (id == "nearby") return true;
    if (id.size() != 36) return false;
    for (size_t i = 0; i < id.size(); ++i) {
        const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
        if (dash ? id[i] != '-' : !std::isxdigit(static_cast<unsigned char>(id[i]))) return false;
    }
    return true;
}

class Server {
public:
    Server(const Config& config, const Host& host) : config_(config), host_(host) {
        origins_ = config.extra_origins;
        origins_.push_back(PLANNER_ORIGIN);
    }

    void run() {
        listener_ = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (listener_ == NO_SOCKET) return host_.log("Cannot create the link socket");
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_port = htons(static_cast<uint16_t>(config_.port));
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
#ifdef _WIN32
        // Another program must not take the port while the game holds it.
        BOOL exclusive = TRUE;
        setsockopt(listener_, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&exclusive), sizeof exclusive);
#endif
        if (::bind(listener_, reinterpret_cast<sockaddr*>(&address), sizeof address) != 0 ||
            ::listen(listener_, 8) != 0) {
            close_socket(listener_);
            return host_.log("Cannot listen on 127.0.0.1:" + std::to_string(config_.port) +
                             "; another program uses the port. The planner cannot connect until the game restarts.");
        }
        std::string allowed;
        for (auto& origin : origins_) allowed += (allowed.empty() ? "" : ", ") + origin;
        host_.log("Listening on 127.0.0.1:" + std::to_string(config_.port) + " for " + allowed);
        while (!stopping) {
            fd_set read;
            FD_ZERO(&read);
            FD_SET(listener_, &read);
            socket_t highest = listener_;
            for (auto& c : clients_) {
                FD_SET(c.socket, &read);
                highest = std::max(highest, c.socket);
            }
            timeval wait{0, 250 * 1000};
            const int ready = ::select(static_cast<int>(highest + 1), &read, nullptr, nullptr, &wait);
            if (ready > 0 && FD_ISSET(listener_, &read)) accept_client();
            if (ready > 0)
                for (auto& c : clients_)
                    if (c.socket != NO_SOCKET && FD_ISSET(c.socket, &read)) receive(c);
            prune();
            watch_snapshot();
            watch_settings();
        }
        for (auto& c : clients_) close_socket(c.socket);
        clients_.clear();
        close_socket(listener_);
    }

private:
    const Config config_;
    const Host host_;
    std::vector<std::string> origins_;
    socket_t listener_ = NO_SOCKET;
    std::vector<Client> clients_;
    std::string snapshot_;
    std::filesystem::file_time_type snapshot_time_{};
    uintmax_t snapshot_size_ = 0;
    bool hud_shown_ = false;
    std::string settings_;
    std::string last_refusal_;

    /** Logs why a page was turned away, once per distinct reason, so a retrying page cannot flood the log. */
    void refuse(Client& c, const char* status, const std::string& why) {
        if (why != last_refusal_) {
            last_refusal_ = why;
            host_.log("Refused a page: " + why);
        }
        respond(c.socket, status);
        drop(c);
    }

    void accept_client() {
        const socket_t s = ::accept(listener_, nullptr, nullptr);
        if (s == NO_SOCKET) return;
        if (clients_.size() >= MAX_CLIENTS) {
            respond(s, "503 Service Unavailable");
            return close_socket(s);
        }
        // A slow page must not stall the game's link for long.
#ifdef _WIN32
        DWORD timeout = 2000;
#else
        timeval timeout{2, 0};
#endif
        setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof timeout);
        clients_.push_back({s, false, {}});
    }

    void drop(Client& c) {
        close_socket(c.socket);
        c.socket = NO_SOCKET;
    }

    void prune() {
        const bool had_open = std::any_of(clients_.begin(), clients_.end(), [](const Client& c) { return c.open; });
        clients_.erase(std::remove_if(clients_.begin(), clients_.end(),
                                      [](const Client& c) { return c.socket == NO_SOCKET; }),
                       clients_.end());
        const bool has_open = std::any_of(clients_.begin(), clients_.end(), [](const Client& c) { return c.open; });
        if (had_open && !has_open && hud_shown_) {
            host_.hud({});
            hud_shown_ = false;
        }
    }

    void receive(Client& c) {
        char buf[4096];
        const int n = ::recv(c.socket, buf, sizeof buf, 0);
        if (n <= 0) return drop(c);
        c.buffer.append(buf, static_cast<size_t>(n));
        if (!c.open) return handshake(c);
        while (c.socket != NO_SOCKET && read_frame(c)) {
        }
    }

    void handshake(Client& c) {
        const auto end = c.buffer.find("\r\n\r\n");
        if (end == std::string::npos) {
            if (c.buffer.size() > MAX_REQUEST) respond(c.socket, "431 Request Header Fields Too Large"), drop(c);
            return;
        }
        std::istringstream lines(c.buffer.substr(0, end));
        std::string request;
        std::getline(lines, request);
        if (!request.empty() && request.back() == '\r') request.pop_back();
        std::vector<std::pair<std::string, std::string>> headers;
        for (std::string line; std::getline(lines, line);) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            const auto colon = line.find(':');
            if (colon == std::string::npos) return respond(c.socket, "400 Bad Request"), drop(c);
            headers.emplace_back(lower(trim(line.substr(0, colon))), trim(line.substr(colon + 1)));
        }
        auto header = [&](const char* name, std::string& value) {
            int count = 0;
            for (auto& [key, v] : headers)
                if (key == name) value = v, ++count;
            return count == 1;
        };
        std::string host, origin, upgrade, connection, version, key;
        const std::string port = std::to_string(config_.port);
        // Exact Host and Origin stop DNS rebinding and other websites before anything else.
        if (!header("host", host) || (host != "127.0.0.1:" + port && host != "localhost:" + port) ||
            !header("origin", origin) || std::find(origins_.begin(), origins_.end(), origin) == origins_.end())
            return refuse(c, "403 Forbidden",
                          "website " + (origin.empty() ? std::string("(none)") : origin) + " with host " + host +
                              " is not allowed; add its origin to Extra website origins and restart the game");
        if (request != "GET /v1/link HTTP/1.1") return refuse(c, "404 Not Found", "unknown request " + request.substr(0, 80));
        if (!header("upgrade", upgrade) || lower(upgrade) != "websocket" || !header("connection", connection) ||
            lower(connection).find("upgrade") == std::string::npos || !header("sec-websocket-version", version) ||
            version != "13" || !header("sec-websocket-key", key) || !valid_key(key))
            return refuse(c, "400 Bad Request", "not a WebSocket upgrade");
        c.buffer.erase(0, end + 4);
        if (!send_all(c.socket, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                                "Sec-WebSocket-Accept: " + accept_key(key) + "\r\n\r\n"))
            return drop(c);
        c.open = true;
        last_refusal_.clear();
        host_.log("Planner connected from " + origin);
        // The planner connecting is the user's consent to live sync over this link.
        host_.setting("planner_inventory", "live_export", "true");
        host_.setting("planner_inventory", "live_transport", "link");
        send(c, std::string("{\"link\":\"hello\",\"version\":") + json_string(VERSION) + "}");
        settings_ = settings_json();
        send(c, settings_);
        if (!snapshot_.empty()) send(c, snapshot_);
        while (c.socket != NO_SOCKET && read_frame(c)) {
        }
    }

    void send(Client& c, const std::string& text) {
        if (c.socket != NO_SOCKET && !send_all(c.socket, frame(0x1, text))) drop(c);
    }

    void close_with(Client& c, uint16_t code) {
        send_all(c.socket, frame(0x8, std::string{static_cast<char>(code >> 8), static_cast<char>(code & 0xFF)}));
        drop(c);
    }

    /** Handles one complete client frame; false when more bytes are needed or the client is gone. */
    bool read_frame(Client& c) {
        const std::string& b = c.buffer;
        if (b.size() < 2) return false;
        const uint8_t first = uint8_t(b[0]), second = uint8_t(b[1]);
        const bool fin = first & 0x80;
        const uint8_t opcode = first & 0x0F;
        if ((first & 0x70) || !(second & 0x80)) return close_with(c, 1002), false;  // reserved bits; clients must mask
        uint64_t length = second & 0x7F;
        size_t offset = 2;
        if (length == 126) {
            if (b.size() < 4) return false;
            length = (uint8_t(b[2]) << 8) | uint8_t(b[3]);
            offset = 4;
        } else if (length == 127) {
            if (b.size() < 10) return false;
            length = 0;
            for (int i = 0; i < 8; ++i) length = (length << 8) | uint8_t(b[2 + i]);
            offset = 10;
        }
        if (length > MAX_MESSAGE) return close_with(c, 1009), false;
        if (b.size() < offset + 4 + length) return false;
        std::string payload = b.substr(offset + 4, static_cast<size_t>(length));
        for (size_t i = 0; i < payload.size(); ++i) payload[i] ^= b[offset + (i % 4)];
        c.buffer.erase(0, offset + 4 + static_cast<size_t>(length));
        // Commands are small: a fragmented message is never needed.
        if (!fin || opcode == 0x0) return close_with(c, 1003), false;
        switch (opcode) {
            case 0x1: command(c, payload); return c.socket != NO_SOCKET;
            case 0x8: return close_with(c, 1000), false;
            case 0x9: send_all(c.socket, frame(0xA, payload)); return true;
            case 0xA: return true;
            default: return close_with(c, 1003), false;
        }
    }

    void reply_error(Client& c, const std::string& message) {
        send(c, "{\"link\":\"error\",\"message\":" + json_string(message) + "}");
    }

    void command(Client& c, const std::string& text) {
        const auto newline = text.find('\n');
        const std::string name = text.substr(0, newline);
        // Only the HUD list has more lines; one command is one line.
        if (newline != std::string::npos && name != "hud") return reply_error(c, "Unknown command");
        if (name == "sync") return lua_command(c, "sync");
        if (name.rfind("altar ", 0) == 0) {
            const std::string id = name.substr(6);
            if (!altar_id(id)) return reply_error(c, "Unknown altar");
            return lua_command(c, "altar " + id);
        }
        if (name.rfind("set ", 0) == 0) return set(c, name.substr(4));
        if (name == "hud") {
            std::vector<std::string> lines;
            std::istringstream rest(newline == std::string::npos ? "" : text.substr(newline + 1));
            for (std::string line; lines.size() < MAX_HUD_LINES && std::getline(rest, line);) {
                const std::string clean = hud_text(line);
                if (!clean.empty()) lines.push_back(clean);
            }
            host_.hud(lines);
            hud_shown_ = !lines.empty();
            return;
        }
        reply_error(c, "Unknown command");
    }

    /** "set <name> <value>": changes one of SETTINGS, checked here as strictly as EMF would. */
    void set(Client& c, const std::string& rest) {
        const auto space = rest.find(' ');
        const std::string name = rest.substr(0, space), value = space == std::string::npos ? "" : rest.substr(space + 1);
        const auto s = std::find_if(SETTINGS.begin(), SETTINGS.end(), [&](const Setting& s) { return name == s.name; });
        if (s == SETTINGS.end()) return reply_error(c, "Unknown setting");
        if (host_.read(s->mod, s->key) == NO_SETTING)
            return reply_error(c, std::string("Update the ") + s->mod + " mod to change " + name);
        bool valid;
        if (s->flag) valid = value == "true" || value == "false";
        else if (!s->choices.empty())
            valid = std::any_of(s->choices.begin(), s->choices.end(), [&](const char* choice) { return value == choice; });
        else {
            // Plain decimal digits: no sign, fraction, or leading zero.
            valid = !value.empty() && value.size() <= 3 && value[0] != '0' &&
                    std::all_of(value.begin(), value.end(), [](char ch) { return ch >= '0' && ch <= '9'; }) &&
                    std::stoi(value) >= s->min && std::stoi(value) <= s->max;
        }
        if (!valid) return reply_error(c, std::string("Invalid value for ") + name);
        host_.setting(s->mod, s->key, value.c_str());
        watch_settings();
    }

    /** The current values of SETTINGS that the installed mods declare, as the page reads them. */
    std::string settings_json() {
        std::string out = "{\"link\":\"settings\"";
        for (auto& s : SETTINGS) {
            const int64_t value = host_.read(s.mod, s.key);
            if (value == NO_SETTING || value < s.min || value > s.max) continue;
            out += ",\"" + std::string(s.name) + "\":";
            if (s.flag) out += value ? "true" : "false";
            else if (!s.choices.empty()) out += json_string(s.choices[static_cast<size_t>(value)]);
            else out += std::to_string(value);
        }
        return out + "}";
    }

    /** Sends every page the settings again when they change, also from EMF's Mods tab. */
    void watch_settings() {
        if (std::none_of(clients_.begin(), clients_.end(), [](const Client& c) { return c.open; })) return;
        const std::string now = settings_json();
        if (now == settings_) return;
        settings_ = now;
        for (auto& c : clients_)
            if (c.open) send(c, settings_);
    }

    /** Hands a command to the Lua mod: written aside, then renamed in whole. */
    void lua_command(Client& c, const std::string& line) {
        const auto temp = config_.export_dir / "link-command.tmp";
        const auto target = config_.export_dir / "link-command.txt";
        {
            std::ofstream out(temp, std::ios::binary | std::ios::trunc);
            out << line << '\n';
            if (!out.flush()) return reply_error(c, "Cannot write to the inventory mod's export folder");
        }
#ifdef _WIN32
        const bool moved = MoveFileExW(temp.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING) != 0;
#else
        const bool moved = std::rename(temp.c_str(), target.c_str()) == 0;
#endif
        if (!moved) reply_error(c, "Cannot hand the command to the inventory mod");
    }

    /** Pushes the Lua mod's newest complete link snapshot to every page. */
    void watch_snapshot() {
        const auto path = config_.export_dir / "inventory-link.json";
        std::error_code error;
        const auto time = std::filesystem::last_write_time(path, error);
        if (error) return;
        const auto size = std::filesystem::file_size(path, error);
        if (error || (time == snapshot_time_ && size == snapshot_size_) || size > MAX_SNAPSHOT) return;
        std::ifstream in(path, std::ios::binary);
        std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
        // The mod writes in place, ending with "}\n": retry a partial read on the next pass.
        if (!in.good() && !in.eof()) return;
        if (text.size() < 2 || text.compare(text.size() - 2, 2, "}\n") != 0) return;
        snapshot_time_ = time, snapshot_size_ = size;
        text.pop_back();
        if (text == snapshot_) return;
        snapshot_ = text;
        for (auto& c : clients_)
            if (c.open) send(c, snapshot_);
    }
};

}  // namespace

std::string accept_key(const std::string& client_key) {
    return base64(sha1(client_key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
}

std::vector<std::string> split_origins(const std::string& text) {
    std::vector<std::string> out;
    std::istringstream words(text);
    for (std::string word; words >> word;) {
        // Exact scheme and host[:port], without a path or trailing slash.
        const bool scheme = word.rfind("http://", 0) == 0 || word.rfind("https://", 0) == 0;
        const auto rest = word.substr(word.find("//") + 2);
        if (scheme && !rest.empty() && rest.find_first_of("/?#@*") == std::string::npos) out.push_back(word);
    }
    return out;
}

void run(const Config& config, const Host& host) {
    stopping = false;
#ifdef _WIN32
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return host.log("Cannot start Winsock");
#endif
    Server(config, host).run();
}

void stop() { stopping = true; }

}  // namespace planner_link
