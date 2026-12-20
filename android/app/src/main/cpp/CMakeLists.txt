cmake_minimum_required(VERSION 3.22.1)
project(stockfish_jni LANGUAGES CXX)

set(SF_SRC "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../src")

set(STOCKFISH_SOURCES
    ${SF_SRC}/attacks.cpp
    ${SF_SRC}/benchmark.cpp
    ${SF_SRC}/bitboard.cpp
    ${SF_SRC}/engine.cpp
    ${SF_SRC}/evaluate.cpp
    ${SF_SRC}/memory.cpp
    ${SF_SRC}/misc.cpp
    ${SF_SRC}/movegen.cpp
    ${SF_SRC}/movepick.cpp
    ${SF_SRC}/position.cpp
    ${SF_SRC}/score.cpp
    ${SF_SRC}/search.cpp
    ${SF_SRC}/thread.cpp
    ${SF_SRC}/timeman.cpp
    ${SF_SRC}/tt.cpp
    ${SF_SRC}/tune.cpp
    ${SF_SRC}/uci.cpp
    ${SF_SRC}/ucioption.cpp
    ${SF_SRC}/syzygy/tbprobe.cpp
    ${SF_SRC}/nnue/network.cpp
    ${SF_SRC}/nnue/nnue_accumulator.cpp
    ${SF_SRC}/nnue/nnue_misc.cpp
    ${SF_SRC}/nnue/features/full_threats.cpp
    ${SF_SRC}/nnue/features/k32h3.cpp
    ${SF_SRC}/nnue/features/pp_3wide.cpp
)

add_library(stockfish_jni SHARED
    stockfish_jni.cpp
    ${STOCKFISH_SOURCES}
)

target_include_directories(stockfish_jni PRIVATE
    ${SF_SRC}
)

target_compile_options(stockfish_jni PRIVATE
    -std=c++17
    -O3
    -fno-exceptions
    -DNNUE_EMBEDDING_OFF
    -DNDEBUG
    -Wall
    -Wno-unused-parameter
    -Wno-sign-compare
)

if(ANDROID_ABI STREQUAL "arm64-v8a")
    target_compile_options(stockfish_jni PRIVATE
        -DIS_64BIT
        -DUSE_NEON=8
        -DUSE_POPCNT
        -march=armv8.2-a+dotprod
        -DUSE_NEON_DOTPROD
    )
elseif(ANDROID_ABI STREQUAL "armeabi-v7a")
    target_compile_options(stockfish_jni PRIVATE
        -DUSE_NEON=7
        -mfpu=neon
    )
elseif(ANDROID_ABI STREQUAL "x86_64")
    target_compile_options(stockfish_jni PRIVATE
        -DIS_64BIT
        -DUSE_POPCNT
        -DUSE_SSE2
        -DUSE_SSSE3
        -DUSE_SSE41
        -msse4.1
        -mpopcnt
    )
endif()

target_link_libraries(stockfish_jni
    log
    android
)
