package dev.energyflow.trading.shared.web;

import dev.energyflow.trading.shared.error.BadRequestException;
import java.util.Map;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

/** Parses `page`, `size` and `sort=field,dir` against a whitelist of sortable fields. */
public final class PageRequests {

    public static final int MAX_SIZE = 200;

    private PageRequests() {
    }

    public static Pageable of(int page, int size, String sort, Map<String, String> allowed, Sort fallback) {
        if (page < 0) {
            throw new BadRequestException("page must be >= 0");
        }
        if (size < 1 || size > MAX_SIZE) {
            throw new BadRequestException("size must be between 1 and " + MAX_SIZE);
        }
        Sort order = fallback;
        if (sort != null && !sort.isBlank()) {
            String[] parts = sort.split(",");
            String property = allowed.get(parts[0].trim());
            if (property == null) {
                throw new BadRequestException("Unsupported sort field: " + parts[0] + " (allowed: " + allowed.keySet() + ")");
            }
            Sort.Direction direction = parts.length > 1 && parts[1].trim().equalsIgnoreCase("desc")
                    ? Sort.Direction.DESC : Sort.Direction.ASC;
            order = Sort.by(direction, property).and(fallback);
        }
        return PageRequest.of(page, size, order);
    }
}
