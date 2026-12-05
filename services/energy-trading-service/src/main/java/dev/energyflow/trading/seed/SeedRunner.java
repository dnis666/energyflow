package dev.energyflow.trading.seed;

import java.nio.file.Path;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/** Runs the seed loader at startup when {@code SEED_ENABLED=true} ({@code SEED_DIR}/{@code SEED_PROFILE}). */
@Component
@ConditionalOnProperty(prefix = "energyflow.seed", name = "enabled", havingValue = "true")
public class SeedRunner implements ApplicationRunner {

    private final SeedLoader loader;
    private final SeedProperties props;

    public SeedRunner(SeedLoader loader, SeedProperties props) {
        this.loader = loader;
        this.props = props;
    }

    @Override
    public void run(ApplicationArguments args) {
        loader.load(Path.of(props.dir(), props.profile()));
    }
}
