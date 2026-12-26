FROM eclipse-temurin:17-jdk
WORKDIR /app
COPY . .
WORKDIR /app/backend
RUN mkdir -p out && javac -encoding UTF-8 -d out src/traceiq/*.java
CMD ["java","-cp","out","traceiq.Main"]
