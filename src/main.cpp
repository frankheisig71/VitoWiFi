#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <VitoWiFi.h>
#include <WiFiaccess.h> // include your own WiFi credentials const char* ssid = "your_SSID"; const char* password = "your_PASSWORD";
#include <NTPClient.h>

#if defined(ARDUINO_ARCH_ESP8266)
// optolink on full UART, logging output on secondary
#define SERIAL1 Serial
#define SERIAL2 Serial1
#define SERIALBAUDRATE 74880
#elif defined(ARDUINO_ARCH_ESP32)
// optolink on UART2, logging output on UART1 (connected to USB)
#define SERIAL1 Serial2
#define SERIAL2 Serial
#define SERIALBAUDRATE 115200
#endif

#ifndef SERIALBAUDRATE
  #error Target platform not supported
#endif

WiFiServer server(8080);
VitoWiFi::VitoWiFi<VitoWiFi::VS1> vitoWiFi(&SERIAL1);

// Buffer für Antwort
volatile bool responseReady = false;
volatile bool responseError = false;
volatile int  responseLen   = 0;
String responseValue = "";
String responseRaw   = "";
String respDataType  = "";
String httpHeader    = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n";

WiFiUDP ntpUDP;
NTPClient timeClient(ntpUDP, "192.168.178.1", 3600, 60000); // FritzBox als NTP, +3600 für MEZ, Update jede Minute

void onResponse(const uint8_t* data, uint8_t length, const VitoWiFi::Datapoint& request) {
  // raw data can be accessed through the 'responseValue' argument
  SERIAL2.print("Raw data received:");
  responseRaw = "";
  for (uint8_t i = 0; i < length; ++i) {
    char buffer [32];
    snprintf(buffer, sizeof(buffer), " %02x", data[i]);
    SERIAL2.printf(buffer);
    responseRaw += buffer;
  }
  SERIAL2.print("\n");
  if (respDataType == "write"){
    if (data[0] == 0x00){
      responseReady = true;
    } else {
      responseLen = true;
    }
  }

  // the raw data can be decoded using the datapoint. Be sure to use the correct type
  SERIAL2.printf("%s: ", request.name());
  if (!(request.converter() == VitoWiFi::noconv)) {
    float value = request.decode(data, length);
    char buffer[10];
    if (request.converter() == VitoWiFi::div3600){
      snprintf(buffer, sizeof(buffer), "%.3f", value);
    } else {
      snprintf(buffer, sizeof(buffer), "%.1f", value);
    }
    responseValue = buffer;
  } else if (request.converter() == VitoWiFi::noconv) {
    char buffer[32];
    if (respDataType = "uint8"){
      uint8_t value = request.decode(data, length);
      snprintf(buffer, sizeof(buffer), "%u", value);
    } else if (respDataType = "uint16"){
      uint16_t value = request.decode(data, length);
      snprintf(buffer, sizeof(buffer), "%u", value);
    } else if (respDataType = "uint32"){
      uint32_t value = request.decode(data, length);
      snprintf(buffer, sizeof(buffer), "%u", value);
    } else if (respDataType = "bool"){
      bool value = request.decode(data, length);
      snprintf(buffer, sizeof(buffer), "%s", value?"on":"off");
    } else if (respDataType = "float"){
      float value = request.decode(data, length);
      snprintf(buffer, sizeof(buffer), "%.1f", value);
    } else {
      snprintf(buffer, sizeof(buffer), "%s", "unknown data type");
    }
    responseValue = buffer; 
  }
  SERIAL2.printf("%s\n", responseValue.c_str());
  responseLen = length;
  responseReady = true;
}

void onError(VitoWiFi::OptolinkResult error, const VitoWiFi::Datapoint& request) {
  SERIAL2.printf("Datapoint \"%s\" error: ", request.name());
  if (error == VitoWiFi::OptolinkResult::TIMEOUT) {
    responseValue = "timeout";
  } else if (error == VitoWiFi::OptolinkResult::LENGTH) {
    responseValue = "length";
  } else if (error == VitoWiFi::OptolinkResult::NACK) {
    responseValue = "nack";
  } else if (error == VitoWiFi::OptolinkResult::CRC) {
    responseValue = "crc";
  } else if (error == VitoWiFi::OptolinkResult::ERROR) {
    responseValue = "error";
  }
  SERIAL2.println(responseValue);
  responseError = true;
}

VitoWiFi::Datapoint getDataPoint(String address, String length, String converter) {
  uint16_t    _address   = strtol(address.c_str(), NULL, 16);
  uint8_t     _length    = length.toInt();
  
  responseReady = false;
  responseError = false;
  responseLen = 0;
   
  if (converter == "div3600"){
    return VitoWiFi::Datapoint("custom", _address, _length, VitoWiFi::div3600);
  } else if (converter == "div10"){
    return VitoWiFi::Datapoint("custom", _address, _length, VitoWiFi::div10);
  } else if (converter == "div2"){
    return VitoWiFi::Datapoint("custom", _address, _length, VitoWiFi::div2);
  } else {
    return VitoWiFi::Datapoint("custom", _address, _length, VitoWiFi::noconv);
  }
}


String getQueryValue(const String& query, const String& key) {
  int keyIndex = query.indexOf(key + "=");
  if (keyIndex == -1) return "";
  int valStart = keyIndex + key.length() + 1;
  int amp = query.indexOf('&', valStart);
  if (amp == -1) amp = query.length();
  return query.substring(valStart, amp);
}

String getJsonValue(const String &json, const String &key) {
  int start = json.indexOf("\"" + key + "\"");
  if (start == -1) return "";
  start = json.indexOf(":", start);
  if (start == -1) return "";

  // Überspringe ":" und evtl. Leerzeichen
  start++;
  while (start < (int)json.length() && (json[start] == ' ' || json[start] == '"')) start++;

  int end = start;
  while (end < (int)json.length() && json[end] != ',' && json[end] != '}' && json[end] != '"') end++;

  return json.substring(start, end);
}


String extractPoints(const String& input) {
  const String startMarker = "{\"points\":[";
  const String endMarker   = "]}";

  int startIndex = input.indexOf(startMarker);
  if (startIndex == -1) {
    return "";
  }
  startIndex += startMarker.length(); // Position direkt nach dem Start-Marker

  int endIndex = input.indexOf(endMarker, startIndex);
  if (endIndex == -1) {
    return "";
  }
  return input.substring(startIndex, endIndex);
}

void hexStringToByteArray(const String &hexString, uint8_t *byteArray, uint8_t *byteLength) {
  size_t byteCount = 0;
  String cleanString = hexString;
  cleanString.trim();

  // Leerzeichen entfernen
  cleanString.replace(" ", "");

  // Jeder 2-stellige Hexwert → 1 Byte
  for (size_t i = 0; i < cleanString.length(); i += 2) {
    if (i + 1 >= cleanString.length()) break; // ungerade Länge absichern

    String byteString = cleanString.substring(i, i + 2);
    uint8_t byteValue = (uint8_t) strtol(byteString.c_str(), NULL, 16);
    byteArray[byteCount++] = byteValue;
  }
  *byteLength = (uint8_t)byteCount;
}

String handleRead(String address, String length, String converter) {
  responseReady = false;
  responseError = false;
  responseLen = 0;
  SERIAL2.printf("read datapoint: %s, %s, %s\n", address.c_str(), length.c_str(), converter.c_str());
  vitoWiFi.read(getDataPoint(address, length, converter));
  unsigned long start = millis();
  while (!responseReady && !responseError) {
    vitoWiFi.loop();
    delay(1);
    if ((millis() - start >= 4000) || (millis() < start)){
      responseValue = "time_out";
      responseError = true;
    }
  }

  char json[128];
  if (responseReady) {
    snprintf(json, sizeof(json), "{\"ok\":true,\"data\":\"%s\",\"bytes\":%d,\"raw\":\"%s\" }", responseValue.c_str(), responseLen, responseRaw.c_str());
  } else {
    snprintf(json, sizeof(json), "{\"ok\":false,\"error\":\"%s\"}", responseValue.c_str());
  }
  return json;
}

String handleReadPoints(const String &points) {
  String result = "{\"ok\":true,\"results\":[";
  int pos = 0;
  while (pos < points.length()) {
    int startIndex = points.indexOf('{', pos);
    if (startIndex == -1) break;

    int braceCount = 1;
    int i = startIndex + 1;

    // Suche das passende schließende '}'
    while (i < points.length() && braceCount > 0) {
      if (points[i] == '{') braceCount++;
      else if (points[i] == '}') braceCount--;
      i++;
    }

    if (braceCount == 0) {
      // Extrahiere den Block inklusive der äußeren {}
      String block = points.substring(startIndex, i);
      SERIAL2.printf("Analyze: %s [%i -> %i]\n", block.c_str(), startIndex, i);

      String addressStr = getJsonValue(block, "address");
      String lengthStr  = getJsonValue(block, "length");
      String converter  = getJsonValue(block, "converter");
      String response  = handleRead(addressStr, lengthStr, converter);
      if (pos > 0) result += ",";
      result += response; // val sollte bereits JSON-kompatibel sein (z.B. Zahl oder String mit Anführungszeichen)
      pos = i; // weitersuchen nach dem aktuellen Block
    } else {
      // Kein passendes } gefunden → abbrechen
      break;
    }
  }
  result += "]}";
  return result;
}

String handleWrite(String address, String length, String converter, String value, String dataType) {
  responseReady = false;
  responseError = false;
  responseLen = 0;
  respDataType = "write";

  SERIAL2.printf("handleWrite: add: %s, len: %s, con: %s, val: %s, typ: %s\n", 
                  address.c_str(), length.c_str(), converter.c_str(), value.c_str(), dataType.c_str());

  if (dataType == "uint8"){
    uint8_t data = value.toInt();
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "int8"){
    uint8_t data = static_cast<uint8_t>(value.toInt());
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "uint16"){
    uint16_t data = value.toInt();
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "uint32"){
    uint32_t data = value.toInt();
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "bool"){
    bool data = value.toInt();
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "float"){
    float data = value.toFloat();
    vitoWiFi.write(getDataPoint(address, length, converter), data);
  } else if (dataType == "array"){
    uint8_t data[64];
    uint8_t dataLen;
    uint8_t pointLen = length.toInt();
    hexStringToByteArray(value, data, &dataLen);
    if (dataLen != pointLen){
      responseError = true;
      responseValue = "data length mismatch";
    } else {
      vitoWiFi.write(getDataPoint(address, length, converter), data, dataLen);
    }
  } else {
    responseError = true;
    responseValue = "data type unknown";
  }
  if(!responseError){
    if (dataType == "uint8"){
      unsigned long start = millis();
      while (!responseReady && !responseError) {
        vitoWiFi.loop();
        delay(5);
        if ((millis() - start >= 4000) || (millis() < start)){
          responseValue = "time_out";
          responseError = true;
        }
      }
    } else {
      unsigned long start = millis();
      while (vitoWiFi.isBusy() && (millis() - start < 6000)) {
        vitoWiFi.loop();
        delay(5);
      }
      handleRead(address, length, converter);
      String responseBytes = responseRaw;
      responseBytes.trim();
      responseBytes.replace(" ", "");
      SERIAL2.printf("readBack: val: %s, raw: %s\n", responseValue.c_str(), responseBytes.c_str());

      if (!((responseValue == value) || (responseBytes == value))){
        responseValue = "write_error";
        responseError = true;  
      }
    }
  } 
  char json[128];
  if (!responseError) {
    snprintf(json, sizeof(json), "{\"ok\":true,\"data\":\"%s\",\"bytes\":%d,\"raw\":\"%s\" }", responseValue.c_str(), responseLen, responseRaw.c_str());
  } else {
    snprintf(json, sizeof(json), "{\"ok\":false,\"error\":\"%s\"}", responseValue.c_str());
  }
  return json;
}

String handleWritePoints(const String &points) {
  String result = "{\"ok\":true,\"results\":[";
  int pos = 0;
  while (pos < points.length()) {
    int startIndex = points.indexOf('{', pos);
    if (startIndex == -1) break;
    int braceCount = 1;
    int i = startIndex + 1;
    // Suche das passende schließende '}'
    while (i < points.length() && braceCount > 0) {
      if (points[i] == '{') braceCount++;
      else if (points[i] == '}') braceCount--;
      i++;
    }
    if (braceCount == 0) {
      // Extrahiere den Block inklusive der äußeren {}
      String block = points.substring(startIndex, i);
      SERIAL2.printf("Analyze: %s [%i -> %i]\n", block.c_str(), startIndex, i);
      String addressStr    = getJsonValue(block, "address");
      String lengthStr     = getJsonValue(block, "length");
      String converterStr  = getJsonValue(block, "converter");
      String valueStr      = getJsonValue(block, "value");
      String dataTypeStr   = getJsonValue(block, "datatype");
      String response      = handleWrite(addressStr, lengthStr, converterStr, valueStr, dataTypeStr);
      if (pos > 0) result += ",";
      result += response; // val sollte bereits JSON-kompatibel sein (z.B. Zahl oder String mit Anführungszeichen)
      pos = i; // weitersuchen nach dem aktuellen Block
    } else {
      // Kein passendes } gefunden → abbrechen
      break;
    }
  }
  result += "]}";
  return result;
}

void setup() {
  //setCpuFrequencyMhz(160);  // Senkt den Takt auf 80 MHz

  SERIAL2.begin(SERIALBAUDRATE);
  SERIAL2.print("Setting up vitoWiFi\n");
  delay(1000);
 
  vitoWiFi.onResponse(onResponse);
  vitoWiFi.onError(onError);
  vitoWiFi.begin();

  WiFi.begin(ssid, password);
  SERIAL2.print("Connecting to WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    SERIAL2.print(".");
  }
  SERIAL2.println();
  SERIAL2.print("Connected! IP: ");
  SERIAL2.println(WiFi.localIP());

  server.begin(); // Server starten
  timeClient.begin();

  pinMode(18, OUTPUT); // grüne LED
  pinMode(19, OUTPUT); // rote LED

  SERIAL2.print("Setup finished\n");

}

void loop() {
  WiFiClient client = server.available();
  if (client) {
    Serial.println("Client connected");

    // Request lesen (einfacher Parser, nur GET /read?... erwartet)
    String requestLine = client.readStringUntil('\r');
    client.readStringUntil('\n'); // restliche Zeilen verwerfen
    SERIAL2.println(requestLine);

    // --- Methode und Pfad trennen ---
    int firstSpace = requestLine.indexOf(' ');
    int secondSpace = requestLine.indexOf(' ', firstSpace + 1);
    String method = requestLine.substring(0, firstSpace);             // "GET"
    String fullPath = requestLine.substring(firstSpace + 1, secondSpace); // "/read?address=..."
    if (method == "OPTIONS") {
      client.print("HTTP/1.1 204 No Content\r\n");
      client.print(httpHeader.c_str());
      client.print("\r\n");
    } else {
      // --- Pfad und Parameter trennen ---
      String path       = fullPath;
      String query      = "";
      String addressStr = "";
      String lengthStr  = "";
      String converter  = "";
      String valueStr   = "";
      String dataType   = "";
      String response   = "";
 
      int qMark = fullPath.indexOf('?');
      if (qMark != -1) {
        path = fullPath.substring(0, qMark);  // "/read"
        query = fullPath.substring(qMark + 1); // "address=5525&length=2"
      }
      Serial.printf("Method: %s, Path: %s\n", method.c_str(), path.c_str());

      // --- Antwort vorbereiten ---
      bool pathOK = false;

      if (path == "/read"){     
        if (method == "GET") {
          // ---- Einzelner Read ----
          addressStr = getQueryValue(query, "address");
          lengthStr  = getQueryValue(query, "length");
          converter  = getQueryValue(query, "converter");
          response  = handleRead(addressStr, lengthStr, converter);
          pathOK = true;
        } else if (method == "POST") {
          // ---- Mehrere Reads (Batch) ----
          // Header bis Body überspringen
          String body = "";
          unsigned long timeout = millis();
          while (client.connected() && millis() - timeout < 500) {
            while (client.available()) {
              char c = client.read();
              body += c;
              timeout = millis();
            }
          }
          String points = extractPoints(body);
          Serial.printf("Points empfangen (%d Bytes): %s\n", points.length(), points.c_str());
          if (points.length() > 0){
            response = handleReadPoints(points);
            pathOK = true;
          }
        }
      } else if (path == "/write") {
        if (method == "GET") {
          addressStr = getQueryValue(query, "address");
          lengthStr  = getQueryValue(query, "length");
          converter  = getQueryValue(query, "converter");
          valueStr   = getQueryValue(query, "value");
          dataType   = getQueryValue(query, "datatype");
          response   = handleWrite(addressStr, lengthStr, converter, valueStr, dataType);
          pathOK = true;
        } else if (method == "POST") {
          // ---- Mehrere Reads (Batch) ----
          // Header bis Body überspringen
          String body = "";
          unsigned long timeout = millis();
          while (client.connected() && millis() - timeout < 500) {
            while (client.available()) {
              char c = client.read();
              body += c;
              timeout = millis();
            }
          }
          String points = extractPoints(body);
          Serial.printf("Points empfangen (%d Bytes): %s\n", points.length(), points.c_str());
          if (points.length() > 0){
            response = handleWritePoints(points);
            pathOK = true;
          }
        }
  
      }
      if (pathOK){
        // --- Antwort senden ---
        client.print("HTTP/1.1 200 OK\r\n");
        client.print("Content-Type: application/json\r\n");
        client.print(httpHeader.c_str());
        client.print("\r\n");
        client.print(response);
        client.print("\r\n");  
      }  else {
        client.print("HTTP/1.1 400 Bad Request\r\n");
        client.print("Content-Type: application/json\r\n");
        client.print(httpHeader.c_str());
        client.print("\r\n");
        client.printf("{\"ok\":false,\"error\":\"unknown path: %s\"}\r\n", path.c_str());
      }
    }
    client.stop();
  } 
  vitoWiFi.loop();
  delay(5);
}
