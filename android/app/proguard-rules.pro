# Keep JNI bridge methods called from native Stockfish threads
-keep class com.apexchess.app.core.engine.StockfishBridge { *; }
-keep interface com.apexchess.app.core.engine.StockfishCallback { *; }
