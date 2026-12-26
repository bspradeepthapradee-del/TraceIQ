#!/bin/sh
# Requires JDK 17 or newer. Run from the backend folder.
mkdir -p out && javac -d out src/traceiq/*.java && java -cp out traceiq.Main "$@"
