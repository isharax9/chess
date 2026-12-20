import java.io.File

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

val stockfishRoot = rootProject.projectDir.parentFile
val evaluateHeader = File(stockfishRoot, "src/evaluate.h")
val nnueFileName: String = Regex("""#define\s+EvalFileDefaultName\s+"(nn-[0-9a-f]+\.nnue)"""")
    .find(evaluateHeader.readText())
    ?.groupValues?.get(1)
    ?: error("Could not parse EvalFileDefaultName from ${evaluateHeader.absolutePath}")

val syncStockfishNnue by tasks.registering {
    description = "Ensures Stockfish's default NNUE file is downloaded and copied into assets/nnue"
    val srcNnue = File(stockfishRoot, "src/$nnueFileName")
    val dstDir = file("src/main/assets/nnue")
    val dstNnue = File(dstDir, nnueFileName)

    outputs.file(dstNnue)
    doLast {
        if (!srcNnue.exists()) {
            val process = ProcessBuilder("sh", "../scripts/net.sh")
                .directory(File(stockfishRoot, "src"))
                .inheritIO()
                .start()
            val exitCode = process.waitFor()
            require(exitCode == 0) { "scripts/net.sh failed with exit code $exitCode" }
        }
        require(srcNnue.exists()) { "NNUE file missing after running scripts/net.sh: ${srcNnue.absolutePath}" }
        dstDir.mkdirs()
        if (!dstNnue.exists() || dstNnue.length() != srcNnue.length()) {
            srcNnue.copyTo(dstNnue, overwrite = true)
        }
    }
}

android {
    namespace = "com.apexchess.app"
    compileSdk = 35
    ndkVersion = "27.3.13750724"

    defaultConfig {
        applicationId = "com.apexchess.app"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "STOCKFISH_NNUE_NAME", "\"$nnueFileName\"")

        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }

        externalNativeBuild {
            cmake {
                arguments += listOf(
                    "-DANDROID_STL=c++_static",
                    "-DANDROID_PLATFORM=android-29"
                )
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isDebuggable = true
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.31.6"
        }
    }

    androidResources {
        noCompress += "nnue"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

tasks.named("preBuild") {
    dependsOn(syncStockfishNnue)
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)

    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)

    implementation(libs.androidx.datastore.preferences)

    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    debugImplementation(libs.androidx.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)

    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.kotlinx.coroutines.test)
}
