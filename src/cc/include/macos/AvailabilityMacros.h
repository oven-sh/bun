/* Apple's includes the second for __has_attribute(availability), and other headers count on it. */
#if __has_include_next(<AvailabilityMacros.h>)
#include_next <AvailabilityMacros.h>
#include <Availability.h>
#endif
