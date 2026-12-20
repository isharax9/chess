#include <jni.h>
#include <android/log.h>

#include <atomic>
#include <cstdio>
#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

#include "engine.h"
#include "misc.h"
#include "score.h"
#include "search.h"
#include "tune.h"
#include "uci.h"

namespace {

constexpr const char* kLogTag = "StockfishJNI";

JavaVM* g_jvm = nullptr;

struct JniThreadAttacher {
    JNIEnv* env = nullptr;
    bool attached = false;

    JNIEnv* get() {
        if (!g_jvm) return nullptr;
        JNIEnv* current = nullptr;
        jint status = g_jvm->GetEnv(reinterpret_cast<void**>(&current), JNI_VERSION_1_6);
        if (status == JNI_OK) {
            return current;
        }
        if (status == JNI_EDETACHED) {
            if (g_jvm->AttachCurrentThread(&current, nullptr) == JNI_OK) {
                env = current;
                attached = true;
                return current;
            }
        }
        return nullptr;
    }

    ~JniThreadAttacher() {
        if (attached && g_jvm) {
            g_jvm->DetachCurrentThread();
        }
    }
};

JNIEnv* get_jni_env() {
    thread_local JniThreadAttacher attacher;
    return attacher.get();
}

struct BridgeState {
    std::mutex engineMutex;
    std::unique_ptr<Stockfish::Engine> engine;

    std::mutex callbackMutex;
    jobject callbackGlobalRef = nullptr;
    jmethodID onSearchInfoMethod = nullptr;
    jmethodID onBestMoveMethod = nullptr;
    jmethodID onEngineLogMethod = nullptr;
};

BridgeState g_state;

void parse_wdl(std::string_view wdlStr, int& win, int& draw, int& loss) {
    win = -1;
    draw = -1;
    loss = -1;
    if (wdlStr.empty()) return;
    std::string copy(wdlStr);
    std::sscanf(copy.c_str(), "%d %d %d", &win, &draw, &loss);
}

void extract_score(const Stockfish::Score& score, bool& isMate, int& value) {
    constexpr int kTablebaseCp = 20000;
    if (score.is<Stockfish::Score::Mate>()) {
        auto mate = score.get<Stockfish::Score::Mate>();
        isMate = true;
        value = (mate.plies > 0 ? (mate.plies + 1) : mate.plies) / 2;
    } else if (score.is<Stockfish::Score::Tablebase>()) {
        auto tb = score.get<Stockfish::Score::Tablebase>();
        isMate = false;
        value = (tb.win ? kTablebaseCp : -kTablebaseCp) - tb.plies;
    } else {
        auto units = score.get<Stockfish::Score::InternalUnits>();
        isMate = false;
        value = units.value;
    }
}

void dispatch_log(std::string_view message) {
    __android_log_print(ANDROID_LOG_INFO, kLogTag, "%.*s",
                        static_cast<int>(message.size()), message.data());

    std::lock_guard<std::mutex> lock(g_state.callbackMutex);
    if (!g_state.callbackGlobalRef || !g_state.onEngineLogMethod) return;
    JNIEnv* env = get_jni_env();
    if (!env) return;

    std::string msgStr(message);
    jstring jMsg = env->NewStringUTF(msgStr.c_str());
    env->CallVoidMethod(g_state.callbackGlobalRef, g_state.onEngineLogMethod, jMsg);
    env->DeleteLocalRef(jMsg);
}

void dispatch_info_full(const Stockfish::Engine::InfoFull& info) {
    std::lock_guard<std::mutex> lock(g_state.callbackMutex);
    if (!g_state.callbackGlobalRef || !g_state.onSearchInfoMethod) return;
    JNIEnv* env = get_jni_env();
    if (!env) return;

    bool isMate = false;
    int scoreValue = 0;
    extract_score(info.score, isMate, scoreValue);

    int wdlW = -1, wdlD = -1, wdlL = -1;
    parse_wdl(info.wdl, wdlW, wdlD, wdlL);

    std::string pvStr(info.pv);
    jstring jPv = env->NewStringUTF(pvStr.c_str());

    env->CallVoidMethod(
        g_state.callbackGlobalRef,
        g_state.onSearchInfoMethod,
        static_cast<jint>(info.depth),
        static_cast<jint>(info.selDepth),
        static_cast<jint>(info.multiPV),
        static_cast<jboolean>(isMate ? JNI_TRUE : JNI_FALSE),
        static_cast<jint>(scoreValue),
        static_cast<jint>(wdlW),
        static_cast<jint>(wdlD),
        static_cast<jint>(wdlL),
        static_cast<jlong>(info.nodes),
        static_cast<jlong>(info.nps),
        static_cast<jlong>(info.timeMs),
        jPv
    );
    env->DeleteLocalRef(jPv);
}

void dispatch_info_short(const Stockfish::Engine::InfoShort& info) {
    std::lock_guard<std::mutex> lock(g_state.callbackMutex);
    if (!g_state.callbackGlobalRef || !g_state.onSearchInfoMethod) return;
    JNIEnv* env = get_jni_env();
    if (!env) return;

    bool isMate = false;
    int scoreValue = 0;
    extract_score(info.score, isMate, scoreValue);

    jstring jEmpty = env->NewStringUTF("");
    env->CallVoidMethod(
        g_state.callbackGlobalRef,
        g_state.onSearchInfoMethod,
        static_cast<jint>(info.depth),
        static_cast<jint>(info.depth),
        static_cast<jint>(1),
        static_cast<jboolean>(isMate ? JNI_TRUE : JNI_FALSE),
        static_cast<jint>(scoreValue),
        static_cast<jint>(-1),
        static_cast<jint>(-1),
        static_cast<jint>(-1),
        static_cast<jlong>(0),
        static_cast<jlong>(0),
        static_cast<jlong>(0),
        jEmpty
    );
    env->DeleteLocalRef(jEmpty);
}

void dispatch_bestmove(std::string_view bestMove, std::string_view ponderMove) {
    std::lock_guard<std::mutex> lock(g_state.callbackMutex);
    if (!g_state.callbackGlobalRef || !g_state.onBestMoveMethod) return;
    JNIEnv* env = get_jni_env();
    if (!env) return;

    std::string bestStr(bestMove);
    std::string ponderStr(ponderMove);
    jstring jBest = env->NewStringUTF(bestStr.c_str());
    jstring jPonder = env->NewStringUTF(ponderStr.c_str());

    env->CallVoidMethod(
        g_state.callbackGlobalRef,
        g_state.onBestMoveMethod,
        jBest,
        jPonder
    );

    env->DeleteLocalRef(jBest);
    env->DeleteLocalRef(jPonder);
}

std::string jstring_to_utf8(JNIEnv* env, jstring jstr) {
    if (!jstr) return {};
    const char* chars = env->GetStringUTFChars(jstr, nullptr);
    if (!chars) return {};
    std::string out(chars);
    env->ReleaseStringUTFChars(jstr, chars);
    return out;
}

}  // namespace

extern "C" {

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
    g_jvm = vm;
    return JNI_VERSION_1_6;
}

JNIEXPORT jboolean JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeInit(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jNnueFilePath,
    jobject callbackObj
) {
    std::string nnuePath = jstring_to_utf8(env, jNnueFilePath);
    if (nnuePath.empty() || !std::filesystem::exists(nnuePath)) {
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                            "NNUE file not found at path: %s", nnuePath.c_str());
        return JNI_FALSE;
    }

    {
        std::lock_guard<std::mutex> lock(g_state.callbackMutex);
        if (g_state.callbackGlobalRef) {
            env->DeleteGlobalRef(g_state.callbackGlobalRef);
            g_state.callbackGlobalRef = nullptr;
        }
        g_state.callbackGlobalRef = env->NewGlobalRef(callbackObj);
        jclass cls = env->GetObjectClass(callbackObj);
        g_state.onSearchInfoMethod = env->GetMethodID(
            cls, "onSearchInfo", "(IIIZIIIIJJJLjava/lang/String;)V"
        );
        g_state.onBestMoveMethod = env->GetMethodID(
            cls, "onBestMove", "(Ljava/lang/String;Ljava/lang/String;)V"
        );
        g_state.onEngineLogMethod = env->GetMethodID(
            cls, "onEngineLog", "(Ljava/lang/String;)V"
        );
        env->DeleteLocalRef(cls);

        if (!g_state.onSearchInfoMethod || !g_state.onBestMoveMethod || !g_state.onEngineLogMethod) {
            __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                                "Failed to resolve StockfishCallback JNI method IDs");
            return JNI_FALSE;
        }
    }

    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (g_state.engine) {
        g_state.engine->stop();
        g_state.engine->wait_for_search_finished();
        g_state.engine.reset();
    }

    auto fsPath = Stockfish::path_from_utf8(nnuePath);
    g_state.engine = std::make_unique<Stockfish::Engine>(std::optional<std::filesystem::path>{fsPath});

    Stockfish::Tune::init(g_state.engine->get_options());

    g_state.engine->get_options().add_info_listener([](const std::optional<std::string>& str) {
        if (str.has_value()) {
            dispatch_log(*str);
        }
    });

    g_state.engine->set_on_start([]() {});
    g_state.engine->set_on_iter([](const Stockfish::Engine::InfoIter&) {});
    g_state.engine->set_on_update_no_moves([](const Stockfish::Engine::InfoShort& info) {
        dispatch_info_short(info);
    });
    g_state.engine->set_on_update_full([](const Stockfish::Engine::InfoFull& info) {
        dispatch_info_full(info);
    });
    g_state.engine->set_on_bestmove([](std::string_view best, std::string_view ponder) {
        dispatch_bestmove(best, ponder);
    });
    g_state.engine->set_on_verify_network([](std::string_view msg) {
        dispatch_log(msg);
    });

    // Enable WDL output by default and ensure EvalFile matches full path if non-default filename
    std::istringstream wdlCmd("name UCI_ShowWDL value true");
    g_state.engine->get_options().setoption(wdlCmd);

    dispatch_log("Official Stockfish initialized with NNUE: " + nnuePath);
    return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeSetOption(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jName,
    jstring jValue
) {
    std::string name = jstring_to_utf8(env, jName);
    std::string value = jstring_to_utf8(env, jValue);

    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (!g_state.engine) return;

    g_state.engine->stop();
    g_state.engine->wait_for_search_finished();

    std::istringstream is("name " + name + " value " + value);
    g_state.engine->get_options().setoption(is);
}

JNIEXPORT void JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeNewGame(
    JNIEnv* /* env */,
    jobject /* thiz */
) {
    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (!g_state.engine) return;

    g_state.engine->stop();
    g_state.engine->wait_for_search_finished();
    g_state.engine->search_clear();
}

JNIEXPORT jboolean JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeSetPosition(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jFen,
    jobjectArray jMoves
) {
    std::string fen = jstring_to_utf8(env, jFen);
    std::vector<std::string> moves;
    if (jMoves) {
        jsize count = env->GetArrayLength(jMoves);
        moves.reserve(static_cast<size_t>(count));
        for (jsize i = 0; i < count; ++i) {
            auto jMove = static_cast<jstring>(env->GetObjectArrayElement(jMoves, i));
            moves.push_back(jstring_to_utf8(env, jMove));
            env->DeleteLocalRef(jMove);
        }
    }

    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (!g_state.engine) return JNI_FALSE;

    g_state.engine->stop();
    g_state.engine->wait_for_search_finished();

    auto err = g_state.engine->set_position(fen.empty() ? Stockfish::StartFEN : fen, moves);
    if (err.has_value()) {
        __android_log_print(ANDROID_LOG_WARN, kLogTag,
                            "set_position failed: %s", err->what());
        return JNI_FALSE;
    }
    return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeStartSearch(
    JNIEnv* /* env */,
    jobject /* thiz */,
    jint depth,
    jlong moveTimeMs,
    jlong nodes,
    jboolean infinite
) {
    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (!g_state.engine) return;

    g_state.engine->stop();
    g_state.engine->wait_for_search_finished();

    Stockfish::Search::LimitsType limits;
    limits.startTime = Stockfish::now();
    if (depth > 0) limits.depth = static_cast<int>(depth);
    if (moveTimeMs > 0) limits.movetime = static_cast<Stockfish::TimePoint>(moveTimeMs);
    if (nodes > 0) limits.nodes = static_cast<Stockfish::u64>(nodes);
    if (infinite == JNI_TRUE) limits.infinite = 1;

    g_state.engine->go(limits);
}

JNIEXPORT void JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeStopSearch(
    JNIEnv* /* env */,
    jobject /* thiz */
) {
    std::lock_guard<std::mutex> lock(g_state.engineMutex);
    if (!g_state.engine) return;

    g_state.engine->stop();
    g_state.engine->wait_for_search_finished();
}

JNIEXPORT void JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeDestroy(
    JNIEnv* env,
    jobject /* thiz */
) {
    {
        std::lock_guard<std::mutex> lock(g_state.engineMutex);
        if (g_state.engine) {
            g_state.engine->stop();
            g_state.engine->wait_for_search_finished();
            g_state.engine.reset();
        }
    }
    {
        std::lock_guard<std::mutex> lock(g_state.callbackMutex);
        if (g_state.callbackGlobalRef) {
            env->DeleteGlobalRef(g_state.callbackGlobalRef);
            g_state.callbackGlobalRef = nullptr;
        }
        g_state.onSearchInfoMethod = nullptr;
        g_state.onBestMoveMethod = nullptr;
        g_state.onEngineLogMethod = nullptr;
    }
}

JNIEXPORT jstring JNICALL
Java_com_apexchess_app_core_engine_StockfishBridge_nativeEngineInfo(
    JNIEnv* env,
    jobject /* thiz */
) {
    std::string info = Stockfish::engine_version_info();
    return env->NewStringUTF(info.c_str());
}

}  // extern "C"
