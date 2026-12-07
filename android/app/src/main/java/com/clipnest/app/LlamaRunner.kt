package com.clipnest.app

import android.content.ContentResolver
import android.net.Uri
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.nehuatl.llamacpp.LlamaHelper

/** Java-friendly callback wrapper around the Kotlin llama.cpp library. */
class LlamaRunner(contentResolver: ContentResolver) {
    interface Listener {
        fun onToken(token: String)
        fun onDone(text: String)
        fun onError(message: String)
    }

    private val scope: CoroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val flow: MutableSharedFlow<LlamaHelper.LLMEvent> = MutableSharedFlow(
        replay = 0,
        extraBufferCapacity = 256,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    private val helper: LlamaHelper = LlamaHelper(contentResolver = contentResolver, scope = scope, sharedFlow = flow)
    private var collector: Job? = null

    @Volatile
    var loaded: Boolean = false
        private set

    fun load(model: File, contextLength: Int, onLoaded: Runnable, onError: (String) -> Unit) {
        try {
            helper.load(path = Uri.fromFile(model).toString(), contextLength = contextLength) { _: Long ->
                loaded = true
                onLoaded.run()
            }
        } catch (e: Throwable) {
            onError(e.message ?: e.javaClass.simpleName)
        }
    }

    fun generate(prompt: String, listener: Listener) {
        collector?.cancel()
        collector = scope.launch {
            val job: Job = launch(start = CoroutineStart.UNDISPATCHED) {
                flow.first { event: LlamaHelper.LLMEvent ->
                    when (event) {
                        is LlamaHelper.LLMEvent.Ongoing -> {
                            listener.onToken(event.word)
                            false
                        }
                        is LlamaHelper.LLMEvent.Done -> {
                            helper.stopPrediction()
                            listener.onDone(event.fullText)
                            true
                        }
                        is LlamaHelper.LLMEvent.Error -> {
                            helper.stopPrediction()
                            listener.onError(event.message)
                            true
                        }
                        else -> false
                    }
                }
            }
            try {
                helper.predict(prompt)
            } catch (e: Throwable) {
                job.cancel()
                listener.onError(e.message ?: e.javaClass.simpleName)
            }
        }
    }

    fun abort() {
        try { helper.abort() } catch (_: Throwable) {}
    }

    fun release() {
        collector?.cancel()
        try { helper.abort(); helper.release() } catch (_: Throwable) {}
        loaded = false
    }
}
