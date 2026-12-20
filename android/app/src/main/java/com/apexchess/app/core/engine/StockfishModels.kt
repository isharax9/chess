package com.apexchess.app.core.engine

/**
 * Structured engine evaluation emitted directly from Official Stockfish via JNI.
 * All scores are normalized to the **side to move** unless converted via [toWhitePerspective].
 */
data class EngineScore(
    val isMate: Boolean,
    /** Centipawns if [isMate] is false; moves to mate (positive = side to move mates) if true. */
    val value: Int
) {
    fun negate(): EngineScore = copy(value = -value)

    fun toWhitePerspective(isWhiteToMove: Boolean): EngineScore =
        if (isWhiteToMove) this else negate()

    fun formatDisplay(isWhiteToMove: Boolean = true): String {
        val whiteScore = toWhitePerspective(isWhiteToMove)
        return if (whiteScore.isMate) {
            if (whiteScore.value >= 0) "M${whiteScore.value}" else "-M${-whiteScore.value}"
        } else {
            val pawns = whiteScore.value / 100.0
            if (pawns >= 0) String.format("+%.2f", pawns) else String.format("%.2f", pawns)
        }
    }

    companion object {
        val EQUAL = EngineScore(isMate = false, value = 0)
    }
}

/**
 * Stockfish calibrated WDL probabilities in permille (0..1000 summing to 1000), side-to-move perspective.
 */
data class WdlScore(
    val win: Int,
    val draw: Int,
    val loss: Int
) {
    val isValid: Boolean get() = win >= 0 && draw >= 0 && loss >= 0 && (win + draw + loss) > 0

    fun expectedPoints(): Double {
        if (!isValid) return 0.5
        val total = (win + draw + loss).toDouble()
        return (win + 0.5 * draw) / total
    }

    fun flipped(): WdlScore = WdlScore(win = loss, draw = draw, loss = win)
}

data class EngineLine(
    val depth: Int,
    val selDepth: Int,
    val multiPv: Int,
    val score: EngineScore,
    val wdl: WdlScore?,
    val nodes: Long,
    val nps: Long,
    val timeMs: Long,
    val pvMoves: List<String>
) {
    val bestMoveUci: String? get() = pvMoves.firstOrNull()
}

data class SearchResult(
    val bestMoveUci: String,
    val ponderMoveUci: String?,
    val lines: List<EngineLine>
) {
    val topLine: EngineLine? get() = lines.firstOrNull { it.multiPv == 1 } ?: lines.firstOrNull()
}

data class SearchParams(
    val fen: String,
    val moves: List<String> = emptyList(),
    val depth: Int = 0,
    val moveTimeMs: Long = 0L,
    val nodes: Long = 0L,
    val infinite: Boolean = false,
    val multiPv: Int = 1,
    val limitStrength: Boolean = false,
    val uciElo: Int = 1500,
    val skillLevel: Int = 20
)
