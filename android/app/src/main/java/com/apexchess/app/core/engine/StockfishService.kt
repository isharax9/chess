package com.apexchess.app.core.engine

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Interface for Stockfish search operations, enabling deterministic mocking in JVM unit tests
 * while using [StockfishService] backed by native Official Stockfish on Android devices.
 */
interface ChessEngineClient {
    val state: StateFlow<EngineState>
    val liveLines: StateFlow<List<EngineLine>>

    suspend fun initialize(threads: Int = defaultMobileThreads(), hashMb: Int = 64): Boolean
    suspend fun configureResources(threads: Int, hashMb: Int)
    suspend fun newGame()
    suspend fun search(params: SearchParams): SearchResult
    suspend fun startInfiniteAnalysis(fen: String, multiPv: Int = 3)
    suspend fun stop()
    fun engineVersion(): String
}

sealed interface EngineState {
    data object Uninitialized : EngineState
    data class ExtractingNnue(val progress: Float) : EngineState
    data object Ready : EngineState
    data class Error(val message: String) : EngineState
}

fun defaultMobileThreads(): Int =
    (Runtime.getRuntime().availableProcessors() / 2).coerceIn(1, 4)

/**
 * Thread-safe, coroutine-serialized coordinator around [StockfishBridge].
 * Guarantees that concurrent UI requests (rapid scrubbing in Game Review, Analysis, Bot turns)
 * cleanly stop any active search before reconfiguring options or starting a new search.
 */
class StockfishService(
    private val context: Context
) : ChessEngineClient {

    private val mutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val initialized = AtomicBoolean(false)

    private val _state = MutableStateFlow<EngineState>(EngineState.Uninitialized)
    override val state: StateFlow<EngineState> = _state.asStateFlow()

    private val _liveLines = MutableStateFlow<List<EngineLine>>(emptyList())
    override val liveLines: StateFlow<List<EngineLine>> = _liveLines.asStateFlow()

    private val currentLinesMap = ConcurrentHashMap<Int, EngineLine>()
    private val pendingBestMove = AtomicReference<CompletableDeferred<Pair<String, String?>>?>(null)

    private var cachedThreads: Int = -1
    private var cachedHashMb: Int = -1
    private var cachedMultiPv: Int = -1
    private var cachedLimitStrength: Boolean? = null
    private var cachedUciElo: Int = -1
    private var cachedSkillLevel: Int = -1

    private val callback = object : StockfishCallback {
        override fun onSearchInfo(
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
        ) {
            val wdl = if (wdlWin >= 0 && wdlDraw >= 0 && wdlLoss >= 0) {
                WdlScore(wdlWin, wdlDraw, wdlLoss)
            } else {
                null
            }
            val line = EngineLine(
                depth = depth,
                selDepth = selDepth,
                multiPv = multiPv.coerceAtLeast(1),
                score = EngineScore(isMate = isMate, value = scoreValue),
                wdl = wdl,
                nodes = nodes,
                nps = nps,
                timeMs = timeMs,
                pvMoves = pv.trim().split(' ').filter { it.isNotEmpty() }
            )
            currentLinesMap[line.multiPv] = line
            _liveLines.value = currentLinesMap.values.sortedBy { it.multiPv }
        }

        override fun onBestMove(bestMove: String, ponderMove: String) {
            val deferred = pendingBestMove.getAndSet(null)
            deferred?.complete(bestMove to ponderMove.ifBlank { null })
        }

        override fun onEngineLog(message: String) {
            Log.d(TAG, message)
        }
    }

    override suspend fun initialize(threads: Int, hashMb: Int): Boolean = mutex.withLock {
        if (initialized.get()) return@withLock true
        return@withLock runCatching {
            _state.value = EngineState.ExtractingNnue(0f)
            val nnueFile = NnueAssetExtractor(context).ensureExtracted { progress ->
                _state.value = EngineState.ExtractingNnue(progress)
            }
            val ok = withContext(Dispatchers.IO) {
                StockfishBridge.nativeInit(nnueFile.absolutePath, callback)
            }
            if (!ok) {
                _state.value = EngineState.Error("Stockfish JNI failed to initialize with ${nnueFile.name}")
                return@runCatching false
            }
            applyResourceOptionsLocked(threads, hashMb)
            StockfishBridge.nativeSetOption("UCI_ShowWDL", "true")
            initialized.set(true)
            _state.value = EngineState.Ready
            true
        }.getOrElse { err ->
            Log.e(TAG, "Stockfish initialization error", err)
            _state.value = EngineState.Error(err.message ?: "Unknown engine initialization error")
            false
        }
    }

    override suspend fun configureResources(threads: Int, hashMb: Int) = mutex.withLock {
        if (!initialized.get()) return@withLock
        withContext(Dispatchers.IO) {
            applyResourceOptionsLocked(threads, hashMb)
        }
    }

    private fun applyResourceOptionsLocked(threads: Int, hashMb: Int) {
        val safeThreads = threads.coerceIn(1, 8)
        val safeHash = hashMb.coerceIn(16, 256)
        if (cachedThreads != safeThreads) {
            StockfishBridge.nativeSetOption("Threads", safeThreads.toString())
            cachedThreads = safeThreads
        }
        if (cachedHashMb != safeHash) {
            StockfishBridge.nativeSetOption("Hash", safeHash.toString())
            cachedHashMb = safeHash
        }
    }

    private fun applySearchOptionsLocked(params: SearchParams) {
        val clampedMultiPv = params.multiPv.coerceIn(1, 20)
        if (cachedMultiPv != clampedMultiPv) {
            StockfishBridge.nativeSetOption("MultiPV", clampedMultiPv.toString())
            cachedMultiPv = clampedMultiPv
        }
        if (cachedLimitStrength != params.limitStrength) {
            StockfishBridge.nativeSetOption("UCI_LimitStrength", params.limitStrength.toString())
            cachedLimitStrength = params.limitStrength
        }
        if (params.limitStrength) {
            val clampedElo = params.uciElo.coerceIn(1320, 3190)
            if (cachedUciElo != clampedElo) {
                StockfishBridge.nativeSetOption("UCI_Elo", clampedElo.toString())
                cachedUciElo = clampedElo
            }
        } else {
            val clampedSkill = params.skillLevel.coerceIn(0, 20)
            if (cachedSkillLevel != clampedSkill) {
                StockfishBridge.nativeSetOption("Skill Level", clampedSkill.toString())
                cachedSkillLevel = clampedSkill
            }
        }
    }

    override suspend fun newGame() = mutex.withLock {
        if (!initialized.get()) return@withLock
        withContext(Dispatchers.IO) {
            stopAndClearPendingLocked()
            StockfishBridge.nativeNewGame()
        }
    }

    override suspend fun search(params: SearchParams): SearchResult = mutex.withLock {
        check(initialized.get()) { "StockfishService must be initialized before search()" }
        return@withLock withContext(Dispatchers.IO) {
            stopAndClearPendingLocked()
            currentLinesMap.clear()
            _liveLines.value = emptyList()

            applySearchOptionsLocked(params)

            val ok = StockfishBridge.nativeSetPosition(params.fen, params.moves.toTypedArray())
            require(ok) { "Stockfish rejected position FEN=${params.fen} moves=${params.moves}" }

            val deferred = CompletableDeferred<Pair<String, String?>>()
            pendingBestMove.set(deferred)

            StockfishBridge.nativeStartSearch(
                depth = params.depth,
                moveTimeMs = params.moveTimeMs,
                nodes = params.nodes,
                infinite = params.infinite
            )

            val (bestMove, ponderMove) = deferred.await()
            val linesSnapshot = currentLinesMap.values.sortedBy { it.multiPv }
            SearchResult(
                bestMoveUci = bestMove,
                ponderMoveUci = ponderMove,
                lines = linesSnapshot
            )
        }
    }

    override suspend fun startInfiniteAnalysis(fen: String, multiPv: Int) = mutex.withLock {
        if (!initialized.get()) return@withLock
        withContext(Dispatchers.IO) {
            stopAndClearPendingLocked()
            currentLinesMap.clear()
            _liveLines.value = emptyList()

            applySearchOptionsLocked(
                SearchParams(
                    fen = fen,
                    infinite = true,
                    multiPv = multiPv,
                    limitStrength = false,
                    skillLevel = 20
                )
            )
            val ok = StockfishBridge.nativeSetPosition(fen, emptyArray())
            if (ok) {
                val deferred = CompletableDeferred<Pair<String, String?>>()
                pendingBestMove.set(deferred)
                StockfishBridge.nativeStartSearch(
                    depth = 0,
                    moveTimeMs = 0L,
                    nodes = 0L,
                    infinite = true
                )
            }
        }
    }

    override suspend fun stop() = mutex.withLock {
        if (!initialized.get()) return@withLock
        withContext(Dispatchers.IO) {
            stopAndClearPendingLocked()
        }
    }

    private fun stopAndClearPendingLocked() {
        StockfishBridge.nativeStopSearch()
        pendingBestMove.getAndSet(null)?.cancel()
    }

    override fun engineVersion(): String =
        runCatching { StockfishBridge.nativeEngineInfo() }.getOrDefault("Stockfish (Official Fork)")

    fun shutdown() {
        scope.launch(Dispatchers.IO) {
            mutex.withLock {
                if (initialized.getAndSet(false)) {
                    stopAndClearPendingLocked()
                    StockfishBridge.nativeDestroy()
                    _state.value = EngineState.Uninitialized
                }
            }
        }
    }

    companion object {
        private const val TAG = "StockfishService"
    }
}
