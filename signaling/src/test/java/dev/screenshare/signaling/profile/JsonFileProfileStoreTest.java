package dev.screenshare.signaling.profile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class JsonFileProfileStoreTest {

    @TempDir
    Path dir;

    private Path file() {
        return dir.resolve("sub").resolve("profiles.json");
    }

    @Test
    void setGetRemoveAndPersistAcrossInstances() throws Exception {
        var store = new JsonFileProfileStore(file()); // thư mục cha chưa có: tự tạo
        assertThat(store.displayName("alice")).isEmpty();
        store.setDisplayName("alice", "  Alice ✨ ");
        assertThat(store.displayName("alice")).contains("Alice ✨");

        assertThat(new JsonFileProfileStore(file()).displayName("alice")).contains("Alice ✨");
        JsonNode root = new ObjectMapper().readTree(Files.readString(file()));
        assertThat(root.get("version").asInt()).isEqualTo(1);
        assertThat(root.get("displayNames").get("alice").asString()).isEqualTo("Alice ✨");

        store.setDisplayName("alice", "   "); // rỗng = xoá
        assertThat(store.displayName("alice")).isEmpty();
        assertThat(new JsonFileProfileStore(file()).displayName("alice")).isEmpty();
        try (Stream<Path> s = Files.list(file().getParent())) {
            assertThat(s.map(p -> p.getFileName().toString())).containsExactly("profiles.json"); // không để lại file .tmp
        }
    }

    @Test
    void validation() {
        var store = new JsonFileProfileStore(file());
        assertThat(JsonFileProfileStore.normalize("a".repeat(32))).hasSize(32);
        assertThat(JsonFileProfileStore.normalize("😀".repeat(32))).isNotNull(); // 32 code point = 64 char
        assertThat(JsonFileProfileStore.normalize("😀".repeat(33))).isNull();
        for (String bad : List.of("a".repeat(33), "a\u0000b", "a\nb", "a\tb", "a b", "a b", "a‮b",
                "a‪b", "a⁦b", "a⁩b", "a\u007Fb")) {
            assertThat(JsonFileProfileStore.normalize(bad)).as(bad).isNull();
            assertThatThrownBy(() -> store.setDisplayName("alice", bad)).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(JsonFileProfileStore.normalize(null)).isNull();
        assertThat(JsonFileProfileStore.normalize("  ")).isEmpty();
        assertThat(store.displayName("alice")).isEmpty();
    }

    @Test
    void corruptFileFallsBackAndIsKeptAsCopyOnNextWrite() throws Exception {
        Files.createDirectories(file().getParent());
        Files.writeString(file(), "{ this is not json");
        var store = new JsonFileProfileStore(file());
        assertThat(store.displayName("alice")).isEmpty();
        assertThat(Files.readString(file())).isEqualTo("{ this is not json"); // chưa bị ghi đè

        store.setDisplayName("alice", "Alice");
        try (Stream<Path> s = Files.list(file().getParent())) {
            List<Path> copies = s.filter(p -> p.getFileName().toString().startsWith("profiles.json.corrupt-")).toList();
            assertThat(copies).hasSize(1);
            assertThat(Files.readString(copies.get(0))).isEqualTo("{ this is not json");
        }
        assertThat(new JsonFileProfileStore(file()).displayName("alice")).contains("Alice");
    }

    @Test
    void concurrentSetsLeaveAValidFile() throws Exception {
        var store = new JsonFileProfileStore(file());
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<Future<?>> fs = new java.util.ArrayList<>();
            for (int t = 0; t < 8; t++) {
                int tt = t;
                fs.add(pool.submit(() -> {
                    for (int i = 0; i < 25; i++) store.setDisplayName("user" + tt, "Name " + tt + "-" + i);
                }));
            }
            for (Future<?> f : fs) f.get(30, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        var reloaded = new JsonFileProfileStore(file());
        for (int t = 0; t < 8; t++) {
            assertThat(reloaded.displayName("user" + t)).contains("Name " + t + "-24");
        }
    }
}
