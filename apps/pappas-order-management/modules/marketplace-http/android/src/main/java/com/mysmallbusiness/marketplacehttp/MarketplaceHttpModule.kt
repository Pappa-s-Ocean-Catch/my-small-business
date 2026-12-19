package com.mysmallbusiness.marketplacehttp

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class MarketplaceHttpModule : Module() {
  // Independent from React Native and WebView cookie stores. Never follow a
  // redirect with the explicit session headers, or persist Set-Cookie responses.
  private val client = OkHttpClient.Builder()
    .cookieJar(CookieJar.NO_COOKIES)
    .followRedirects(false)
    .followSslRedirects(false)
    .cache(null)
    .callTimeout(30, TimeUnit.SECONDS)
    .build()

  override fun definition() = ModuleDefinition {
    Name("MarketplaceHttp")
    AsyncFunction("requestAsync") { url: String, method: String, headers: Map<String, String>, body: String? ->
      val builder = Request.Builder().url(url)
      headers.forEach { (name, value) -> builder.header(name, value) }
      val requestBody = if (method == "GET" || method == "HEAD") null else (body ?: "").toRequestBody(null)
      client.newCall(builder.method(method, requestBody).build()).execute().use { response ->
        mapOf(
          "status" to response.code,
          "url" to response.request.url.toString(),
          "headers" to response.headers.names().associateWith { name -> response.headers.values(name).joinToString(", ") },
          "body" to (response.body?.string() ?: ""),
        )
      }
    }
  }
}
