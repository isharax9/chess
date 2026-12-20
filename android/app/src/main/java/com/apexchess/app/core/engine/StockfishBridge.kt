package com.apexchess.app.core.engine

interface StockfishCallback {
    fun onSearchInfo(
        depth: Int,
        selDepth: Int,
        multiPv: Int,
        isMate: Boolean,
        scoreValue: Int,
        wdlWin: Int,
        wdlDraw: Int,
        wdlLoss: Int,
        nodes: Long,
        nps: Long,
        timeMs: Long,
        pv: String
    )

    fun onBestMove(bestMove: String, ponderMove: String)

    fun onEngineLog(message: String)
}

object StockfishBridge {
    init {
        System.loadLibrary("stockfish_jni")
    }

    external fun nativeInit(nnueFilePath: String, callback: StockfishCallback): Boolean
    external fun nativeSetOption(name: String, value: String)
    external fun nativeNewGame()
    external fun nativeSetPosition(fen: String, moves: Array<String>): Boolean
    external fun nativeStartSearch(depth: Int, moveTimeMs: Long, nodes: Long, infinite: Boolean)
    external fun nativeStopSearch()
    external fun nativeDestroy()
    external fun nativeEngineInfo(): String
}
