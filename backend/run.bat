@echo off
rem Requires JDK 17 or newer. Run from the backend folder.
if not exist out mkdir out
javac -d out src\traceiq\*.java && java -cp out traceiq.Main %*
