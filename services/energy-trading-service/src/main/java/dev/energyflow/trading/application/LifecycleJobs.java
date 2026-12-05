package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.ContractRepository;
import java.util.UUID;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Date-driven contract transitions. Each contract is handled in its own transaction; failures are isolated. */
@Component
public class LifecycleJobs {

    private static final Logger log = LoggerFactory.getLogger(LifecycleJobs.class);

    private final ContractRepository contracts;
    private final ContractService service;
    private final TimeProvider time;

    public LifecycleJobs(ContractRepository contracts, ContractService service, TimeProvider time) {
        this.contracts = contracts;
        this.service = service;
        this.time = time;
    }

    @Scheduled(cron = "${energyflow.jobs.lifecycle-cron}", zone = "${energyflow.rules.zone}")
    public JobResult runLifecycle() {
        int activated = each(contracts.findDueForActivation(time.today()), service::activateIfDue);
        int expired = each(contracts.findDueForExpiration(time.today()), service::expireIfDue);
        log.info("Lifecycle job: activated={} expired={}", activated, expired);
        return new JobResult(activated, expired, 0);
    }

    @Scheduled(cron = "${energyflow.jobs.price-adjustment-cron}", zone = "${energyflow.rules.zone}")
    public JobResult runPriceAdjustments() {
        var month = time.currentMonth();
        int adjusted = each(contracts.findDueForPriceAdjustment(month.getMonthValue(),
                month.minusMonths(12).atDay(1), month.getYear()), service::adjustIfDue);
        log.info("IPCA adjustment job for {}: adjusted={}", month, adjusted);
        return new JobResult(0, 0, adjusted);
    }

    private int each(Iterable<UUID> ids, Predicate<UUID> action) {
        int n = 0;
        for (UUID id : ids) {
            try {
                if (action.test(id)) {
                    n++;
                }
            } catch (RuntimeException e) {
                log.error("Scheduled transition failed for contract {}", id, e);
            }
        }
        return n;
    }

    public record JobResult(int activated, int expired, int priceAdjusted) {
    }
}
